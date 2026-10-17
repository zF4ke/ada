import type { ConversationProgress } from '../../../../packages/protocol/src/conversation-progress.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { InterpretationJob } from './store.ts';

/** Transient stages supplement durable attempts without creating one event per token. */
export class InterpretationProgress {
  private current?: ConversationProgress;
  stage(job: InterpretationJob, phase: ConversationProgress['phase'], toolName?: string) {
    const now = new Date().toISOString();
    this.current = { commandId: job.commandId, attemptId: job.attemptId ?? undefined, model: job.request?.model,
      attemptNumber: job.attemptNumber, phase, startedAt: this.current?.commandId === job.commandId ? this.current.startedAt : now,
      updatedAt: now, ...(job.retryAt && phase === 'retrying' ? { retryAt: job.retryAt } : {}),
      ...(job.request?.retryReason ? { retryReason: job.request.retryReason } : {}), ...(toolName ? { toolName } : {}) };
    if (phase === 'retrying' && job.request?.providerFailure) this.current.failure = { ...job.request.providerFailure };
  }
  clear(commandId: string) { if (this.current?.commandId === commandId) this.current = undefined; }
  async read(attempt: (id: string) => Promise<ModelAttempt | undefined>): Promise<ConversationProgress[]> {
    const current = this.current;
    if (!current) return [];
    const model = current.attemptId ? await attempt(current.attemptId) : undefined;
    if (this.current !== current) return this.current ? [{ ...this.current }] : [];
    return [{ ...current, ...(model?.progress && current.phase === 'waiting' ? { phase: model.progress.phase, updatedAt: model.progress.updatedAt } : {}),
      ...(model?.thinking ? { thinking: model.thinking } : {}),
      ...(model?.usage.inputTokens !== null && model?.usage.inputTokens !== undefined ? { inputTokens: model.usage.inputTokens } : {}),
      ...(model?.usage.outputTokens !== null && model?.usage.outputTokens !== undefined ? { outputTokens: model.usage.outputTokens } : {}) }];
  }
}
