import { conversationBootstrap } from './bootstrap.ts';
import { interpretationValidationDiagnostic } from './validation-diagnostic.ts';
export { interpretationTools, scheduleSpecSchema } from './tools.ts';
import toolCorrection from '../../../../resources/prompts/tool-correction.md';
import missingTool from '../../../../resources/prompts/missing-tool.md';
import { EventEmitter } from 'node:events';
import { knowledgeToolResultForModel } from '../knowledge/presentation.ts';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Persistence } from '../persistence.ts';
import type { ModelService } from '../models/service.ts';
import { cliChoice } from '../../../../packages/protocol/src/models.ts';
import type { ChatMessage } from '../models/request.ts';
import type { WorkCoordinator } from '../work/coordinator.ts';
import type { InterpretationJob } from './store.ts';
import type { SemanticIndex } from '../knowledge/indexer.ts';
import { retryableFailure, modelRetryDelay, restartedInference, connectionRetryDelay } from '../models/retry.ts';
import { fitInterpretationContext, shrinkInterpretationContext } from './context-policy.ts';
import { boundedInterpreterToolResult } from './tool-result.ts';
import { interpreterToolResultBytes } from '../models/context-budget.ts';
import { modelOutputReserve, type ModelContextLimits } from '../models/context-limits.ts';
import { modelRepairPolicy, semanticRepairExhausted } from '../models/repair-policy.ts';
import { InterpretationControl } from './control.ts';
import { conversationUsage } from './usage.ts';
import { InterpretationProgress } from './progress.ts';
import { waitForModelAttempt } from '../models/wait.ts';
import { rejectedToolFeedback, withoutCorrectionGuidance } from '../models/tool-feedback.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

type Models = Pick<ModelService, 'state' | 'invoke' | 'attempt'> & Partial<Pick<ModelService, 'contextWindow' | 'contextLimits' | 'settle'>>;
/** Serial interpretation preserves conversational order. Task execution remains independent. */
export class ConversationInterpreter extends EventEmitter {
  private lifetime = new AbortController();
  private control = new InterpretationControl(this.lifetime.signal);
  private running?: Promise<void>;
  private dirty = false;
  private suspended = false;
  private retryPause?: AbortController;
  private activity = new InterpretationProgress();
  constructor(private readonly persistence: Persistence, private readonly models: Models, private readonly work: Pick<WorkCoordinator, 'refresh'> & Partial<Pick<WorkCoordinator, 'yieldToConversation'>>,
    private readonly retrieval?: Pick<SemanticIndex, 'query'>, private readonly sharedScreen?: Pick<import('../work/shared-screen.ts').SharedScreen, 'state' | 'observe'>,
    private readonly retryDelay = connectionRetryDelay) { super(); }
  kick() {
    if (this.lifetime.signal.aborted || this.suspended) return;
    this.dirty = true;
    if (this.running) return;
    this.running = this.run().catch(error => { this.emit('fault', error); }).finally(() => {
      this.running = undefined;
      if (this.dirty && !this.lifetime.signal.aborted) this.kick();
    });
  }
  async retry(commandId: string) { await this.persistence.interpretation('retry', commandId); this.emit('change'); this.kick(); }
  async context() {
    const model = this.models.state().configuration.selected;
    return conversationUsage(model, await this.contextLimits(model), await this.persistence.interpretation('contextRequest'));
  }
  async progress() { return this.activity.read(id => this.models.attempt(id)); }
  async stop(commandId: string) {
    const handling = await this.persistence.interpretation('stop', commandId);
    if (handling.stopped) this.control.stop(commandId);
    this.emit('change'); this.kick();
  }
  private async run() {
    do {
      this.dirty = false;
      if (await this.persistence.interpretation('recoverConflicts')) this.emit('change');
      if (!this.models.state().configured) return;
      let job = await this.persistence.interpretation('next');
      while (job && !this.lifetime.signal.aborted && !this.suspended) {
        const scope = this.control.begin(job.commandId);
        this.activity.stage(job, 'preparing');
        try {
          if ((await this.persistence.interpretation('get', job.commandId))?.stopped) this.control.stop(job.commandId);
          scope.signal.throwIfAborted();
          await this.work.yieldToConversation?.();
          scope.signal.throwIfAborted();
          if (job.retryAt) {
            this.activity.stage(job, 'retrying');
            await this.waitUntilRetry(job.retryAt);
            if (this.suspended) return;
          }
          if (!job.request) {
            const request = await conversationBootstrap({ persistence: this.persistence, models: this.models, retrieval: this.retrieval, sharedScreen: this.sharedScreen }, job, scope.signal);
            scope.signal.throwIfAborted();
            job = await this.persistence.interpretation('prepare', job.commandId, request);
            this.emit('change');
          }
          await this.step(job);
        } catch (error) { if (!scope.signal.aborted && !this.suspended) throw error; }
        finally {
          scope.close();
          const handling = await this.persistence.interpretation('get', job.commandId);
          if (!handling || !['pending', 'interpreting'].includes(handling.status)) this.activity.clear(job.commandId);
        }
        job = await this.persistence.interpretation('next');
      }
    } while (this.dirty && !this.lifetime.signal.aborted && !this.suspended);
  }
  private async step(job: InterpretationJob) {
    try {
      // A dispatched attempt has an immutable fingerprint. Recovery consumes its
      // recorded result before preparing a different projection or generation policy.
      const recorded = await this.models.attempt(job.attemptId!);
      const fitted = recorded ? job.request! : await this.fitContext(job.request!);
      this.control.signal.throwIfAborted();
      if (JSON.stringify(fitted) !== JSON.stringify(job.request!)) {
        await this.persistence.interpretation('continue', job.commandId, job.attemptId!, { ...fitted, id: randomUUID() });
        this.emit('change'); return;
      }
      this.activity.stage(job, 'waiting');
      const result = await waitForModelAttempt(this.models, await this.models.invoke(job.request!, this.control.signal), this.control.signal);
      this.control.signal.throwIfAborted();
      this.activity.stage(job, 'validating');
      if (result.status === 'failed' && result.failure?.code === 'input_limit' && await this.shrinkContext(job)) return;
      if (result.status === 'failed' && (result.failure?.toolFailure || result.failure?.code === 'invalid_tool')) {
        await this.correct(job, result.failure?.toolFailure ?? { kind: 'invalid_tool' }, result); return;
      }
      if (restartedInference(result) || result.status === 'failed' && retryableFailure(result.failure)) {
        const failures = (job.request!.connectionFailures ?? 0) + 1;
        await this.repeat(job, undefined, undefined, modelRetryDelay(result.failure, this.retryDelay(failures)),
          result.failure?.code === 'rate_limited' ? 'rate_limited' : 'connection'); return;
      }
      if (result.status !== 'complete' || !result.tools?.length || !result.continuation) {
        if ((result.status === 'complete' && !result.tools?.length || result.status === 'failed' && result.failure?.code === 'codex_response') && job.request!.toolChoice === 'required') {
          await this.repeat(job, missingTool); return;
        }
        console.error(`Interpretation failed: model=${job.request!.model} status=${result.status} failure=${result.failure?.code ?? 'none'} attempt=${job.attemptId ?? 'none'} error=${result.error ?? 'none'}`);
        if (job.request!.model === cliChoice.id) throw new Error('The CLI route cannot call tools, so Ada cannot interpret messages on it. Select an API route for conversation.');
        if (result.status === 'complete' && !result.tools?.length) throw new Error('This route did not return the required interpretation tool.');
        throw new Error(`Ada could not finish interpreting this message (model ${job.request!.model}, status ${result.status}${result.failure ? `, ${result.failure.code}` : ''}${result.error ? `: ${result.error}` : ''}).`);
      }
      const commit = result.tools.find(tool => tool.name === 'interpret_input');
      if (commit) {
        if (result.tools.length !== 1) { await this.correct(job, { kind: 'mixed-interpretation-and-retrieval', instruction: 'Gather context first, then return interpret_input alone. No consequence was applied.' }, result); return; }
        try { await this.persistence.interpretation('commit', job.commandId, job.attemptId!, commit.arguments.consequences, commit.arguments.knowledge); }
        catch (error) {
          if (error instanceof Error && error.message === 'invalid_input' && await this.correct(job,
            interpretationValidationDiagnostic(error, job.content, commit.arguments), result)) return;
          throw error;
        }
        await this.work.refresh();
      } else {
        const messages: ChatMessage[] = [...job.request!.messages, result.continuation as ChatMessage];
        const window = await this.contextWindow(job.request!.model);
        const resultBytes = interpreterToolResultBytes(window, result.tools.length);
        for (const tool of result.tools) {
          this.activity.stage(job, 'retrieving', tool.name);
          let value;
          if (tool.name === 'inspect_task_progress') {
            const task = await this.persistence.work('task', tool.arguments.taskId as string);
            const result = (task?.continuation as { result?: unknown } | null)?.result;
            value = task ? { taskId: task.id, purpose: task.purpose, goal: task.goal, intent: task.intent, status: task.status, waitReason: task.waitReason, updatedAt: task.updatedAt,
              progress: await this.persistence.work('progress', task.id), result } : { unavailable: true };
          }
          else if (tool.name === 'conversation_history') value = await this.persistence.interpretation('history', job.commandId, tool.arguments.query as string, tool.arguments.cursor as number | undefined, tool.arguments.direction as 'before' | 'after' | undefined);
          else if (tool.name === 'inspect_schedules') {
            if (tool.arguments.scheduleId !== undefined) value = await this.persistence.schedules('get', tool.arguments.scheduleId as string) ?? { unavailable: true };
            else {
              const page = await this.persistence.schedules('page', tool.arguments.before as number | undefined, tool.arguments.includeFinished as boolean | undefined);
              value = { items: page.items.map(schedule => ({ ...schedule, text: schedule.text.slice(0, 500), textTruncated: schedule.text.length > 500 })), nextCursor: page.nextCursor };
            }
          }
          else if (tool.name === 'search_knowledge') {
            const query = { text: tool.arguments.query as string, directIds: tool.arguments.directIds as string[], ...(job.targetId ? { taskId: job.targetId } : {}) };
            value = await this.persistence.search('query', this.retrieval ? await this.retrieval.query(query, this.control.signal) : query);
          }
          else if (tool.name === 'inspect_task_experience') value = await this.persistence.experience('inspect', tool.arguments.taskId as string, tool.arguments.after as number | undefined);
          else if (tool.name === 'inspect_knowledge_evidence') value = await this.persistence.experience('evidence', tool.arguments.recordId as string);
          else if (tool.name === 'inspect_knowledge') value = await this.persistence.knowledge('inspectPassage', tool.arguments.recordId as string, tool.arguments.revisionId as string | undefined, tool.arguments.start as number | undefined, tool.arguments.end as number | undefined) ?? { unavailable: true };
          else throw new Error('The interpreter proposed an unavailable tool.');
          const presented = resultBytes ? boundedInterpreterToolResult(tool.name, value, resultBytes) : knowledgeToolResultForModel(tool.name, value);
          messages.push({ role: 'tool', tool_call_id: tool.id, content: JSON.stringify(presented) });
        }
        await this.persistence.interpretation('continue', job.commandId, job.attemptId!, { ...job.request!, id: randomUUID(), messages,
          semanticRepairs: 0, connectionFailures: 0, retryReason: undefined });
      }
      this.emit('change');
    } catch (error) {
      if (this.control.signal.aborted) throw error;
      if (this.suspended) return; // The durable request remains available for recovery.
      if (error instanceof Error && ['conflict', 'context_stale'].includes(error.message)) {
        if (await this.persistence.interpretation('rebase', job.commandId, job.attemptId!)) {
          this.emit('change');
          await this.waitBeforeRetry(job.attemptNumber);
        }
        return;
      }
      const message = error instanceof Error ? error.message : 'Interpretation failed.';
      await this.persistence.interpretation('fail', job.commandId, job.attemptId!, message);
      this.emit('change');
    }
  }
  private async contextWindow(model: string) {
    return (await this.contextLimits(model)).contextLength;
  }
  private async contextLimits(model: string): Promise<ModelContextLimits> {
    if (this.models.contextLimits) return this.models.contextLimits(model);
    const local = model === 'local/model' ? this.models.state().configuration.local : undefined;
    return local ? { contextLength: local.contextLength, maxOutputTokens: local.maxOutputTokens, outputReserveTokens: local.maxOutputTokens } : { contextLength: await this.models.contextWindow?.(model) };
  }
  private async fitContext(request: NonNullable<InterpretationJob['request']>) {
    const limits = await this.contextLimits(request.model);
    const outputReserve = modelOutputReserve(limits, request.generation?.maxOutputTokens);
    return fitInterpretationContext(request, limits.contextLength, outputReserve);
  }
  private async shrinkContext(job: InterpretationJob) {
    const limits = await this.contextLimits(job.request!.model);
    const outputReserve = modelOutputReserve(limits, job.request!.generation?.maxOutputTokens);
    const fitted = shrinkInterpretationContext(job.request!, limits.contextLength, outputReserve);
    if (!fitted) return false;
    await this.persistence.interpretation('continue', job.commandId, job.attemptId!, { ...fitted, id: randomUUID() });
    this.emit('change'); return true;
  }
  private async correct(job: InterpretationJob, diagnostic: unknown, result?: ModelAttempt) {
    await this.repeat(job, toolCorrection, diagnostic, undefined, undefined, result ? rejectedToolFeedback(result, diagnostic) : []);
    return true;
  }
  private async repeat(job: InterpretationJob, prompt?: string, diagnostic?: unknown, wait?: number,
    retryReason?: import('../../../../packages/protocol/src/conversation-progress.ts').ConversationProgress['retryReason'], feedback: ChatMessage[] = []) {
    this.activity.stage(job, prompt ? 'correcting' : 'retrying');
    const selected = this.models.state().configuration.selected;
    const repairs = selected === job.request!.model ? job.request!.semanticRepairs ?? 0 : 0;
    if (prompt && semanticRepairExhausted(repairs)) throw new Error(`The model could not produce a valid interpretation after ${modelRepairPolicy.maximumConsecutiveRepairs} correction calls. Your input is retained. Choose another model or retry after correcting its configuration.`);
    const messages = prompt ? withoutCorrectionGuidance(job.request!.messages, [toolCorrection, missingTool]) : job.request!.messages;
    await this.persistence.interpretation('continue', job.commandId, job.attemptId!, { ...job.request!, id: randomUUID(),
      model: selected, semanticRepairs: prompt ? repairs + 1 : repairs,
      connectionFailures: prompt || selected !== job.request!.model ? 0 : (job.request!.connectionFailures ?? 0) + 1,
      retryReason: prompt ? prompt === missingTool ? 'missing_tool' : 'correction' : retryReason,
      messages: [...messages, ...feedback, ...(prompt ? [{ role: 'system' as const, content: prompt }] : []),
        ...(diagnostic === undefined ? [] : [{ role: 'user' as const, content: JSON.stringify({ toolValidationFailure: diagnostic }) }])] },
      wait ? new Date(Date.now() + wait).toISOString() : undefined);
    this.emit('change');
    // Startup resumes this persisted deadline before issuing another call.
  }
  private async waitBeforeRetry(attemptNumber: number) {
    await this.waitUntilRetry(new Date(Date.now() + this.retryDelay(attemptNumber)).toISOString());
  }
  private async waitUntilRetry(retryAt: string) {
    if (this.suspended) return;
    this.retryPause = new AbortController();
    try {
      const signal = AbortSignal.any([this.control.signal, this.retryPause.signal]);
      while (Date.now() < Date.parse(retryAt)) await delay(Math.min(60_000, Date.parse(retryAt) - Date.now()), undefined, { signal });
    }
    finally { this.retryPause = undefined; }
  }
  async suspend() { this.suspended = true; this.retryPause?.abort(); await this.running; }
  resumeScheduling() { this.suspended = false; this.kick(); }
  async close() { this.lifetime.abort(); await this.running; }
}
