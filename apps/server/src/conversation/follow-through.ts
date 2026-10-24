import { EventEmitter } from 'node:events';
import type { ModelService } from '../models/service.ts';
import { waitForModelAttempt } from '../models/wait.ts';
import instructions from '../../../../resources/prompts/conversation-follow-through.md';
import identity from '../../../../resources/prompts/identity.md';
import memoryRecall from '../../../../resources/prompts/memory-recall.md';
import writing from '../../../../resources/prompts/writing.md';
import { followThroughReads, followThroughTools, taskContinuation, type FollowThroughPersistence } from './follow-through-tools.ts';
import { semanticRepairExhausted } from '../models/repair-policy.ts';
import type { SemanticIndex } from '../knowledge/indexer.ts';
import { persistenceDetail } from '../persistence.ts';
import { fitFollowThroughContext, shrinkFollowThroughContext } from './follow-through-context.ts';
import { modelOutputReserve, type ModelContextLimits } from '../models/context-limits.ts';
import type { FollowThroughJob } from './store.ts';
import { followThroughPolicy } from './follow-through-policy.ts';

type Models = Pick<ModelService, 'invoke' | 'attempt'> & Partial<Pick<ModelService, 'settle' | 'contextWindow' | 'contextLimits' | 'releaseSession'>>;
/** Task findings become conversation replies only after a revision-fenced commit. */
export class ConversationFollowThrough extends EventEmitter {
  private readonly lifetime = new AbortController();
  private running?: Promise<void>;
  private dirty = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private suspended = false;
  constructor(private readonly persistence: FollowThroughPersistence, private readonly models: Models,
    private readonly retrieval?: Pick<SemanticIndex, 'query'>) { super(); }
  kick() {
    if (this.retryTimer) return;
    this.dirty = true;
    if (this.running || this.suspended || this.lifetime.signal.aborted) return;
    this.running = this.drain().catch(error => { if (!this.lifetime.signal.aborted) { this.scheduleRetry(); this.emit('fault', error); } })
      .finally(() => { this.running = undefined; if (this.dirty && !this.suspended && !this.lifetime.signal.aborted) this.kick(); });
  }
  private async drain() {
    this.dirty = false;
    while (!this.suspended && !this.lifetime.signal.aborted) {
      let job = await this.persistence.interpretation('prepareFollowThrough', `${instructions}\n${identity}\n${memoryRecall}\n${writing}`, followThroughTools);
      if (!job) return;
      let result;
      let limits: ModelContextLimits = {};
      try {
        limits = this.models.contextLimits ? await this.models.contextLimits(job.request.model) : { contextLength: await this.models.contextWindow?.(job.request.model) };
        const fitted = fitFollowThroughContext(job.request, limits.contextLength, modelOutputReserve(limits, job.request.generation?.maxOutputTokens));
        if (JSON.stringify(fitted.messages) !== JSON.stringify(job.request.messages)) {
          const current = await this.persistence.interpretation('continueFollowThrough', job, fitted.messages);
          if (!current) continue;
          job = current;
        }
        result = await waitForModelAttempt(this.models, await this.models.invoke(job.request, this.lifetime.signal), this.lifetime.signal);
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        await this.persistence.interpretation('retryFollowThrough', job, String(error));
        this.scheduleRetry();
        this.emit('fault', error);
        return;
      }
      if (this.suspended) return;
      if (result.failure?.code === 'input_limit') {
        const fitted = shrinkFollowThroughContext(job.request, limits.contextLength, modelOutputReserve(limits, job.request.generation?.maxOutputTokens));
        if (fitted) { await this.persistence.interpretation('continueFollowThrough', job, fitted.messages); continue; }
      }
      if (result.status === 'complete' && result.tools?.length) {
        try {
          const continuation = taskContinuation(result);
          let continuationError: string | undefined;
          if (continuation) {
            try {
              if (await this.persistence.interpretation('requestFollowThroughContinuation', job, continuation)) this.emit('change');
              await this.release(job);
              continue;
            } catch (error) {
              if (!(error instanceof Error) || error.message !== 'invalid_input' && Reflect.get(error, 'code') !== 'invalid_input') throw error;
              continuationError = persistenceDetail(error, 'The continuation request was rejected. No work was started.');
            }
          }
          const { messages, rejected } = await followThroughReads(this.persistence, job, result, this.lifetime.signal,
            limits.contextLength, this.retrieval, continuationError);
          if (rejected && semanticRepairExhausted(job.request.semanticRepairs ?? 0)) throw new Error('The task answer could not correct its tool arguments.');
          if (this.suspended) return;
          await this.persistence.interpretation('continueFollowThrough', job, messages, rejected);
          continue;
        } catch (error) {
          if (this.lifetime.signal.aborted) return;
          await this.persistence.interpretation('retryFollowThrough', job, String(error));
          this.scheduleRetry(); this.emit('fault', error); return;
        }
      }
      if (result.status !== 'complete' || !result.text?.trim() || result.text.length > followThroughPolicy.maximumReplyCharacters) {
        await this.release(job);
        await this.persistence.interpretation('retryFollowThrough', job);
        this.scheduleRetry();
        this.emit('fault', new Error('The task answer did not complete. Its findings remain retained for retry.'));
        this.dirty = false;
        return;
      }
      if (await this.persistence.interpretation('commitFollowThrough', job, result.text)) this.emit('change');
      await this.release(job);
    }
  }
  private async release(job: FollowThroughJob) {
    if (!job.request.sessionId) return;
    try { await this.models.releaseSession?.(job.request.sessionId); }
    catch (error) { this.emit('fault', error); }
  }
  private scheduleRetry() {
    this.dirty = false;
    if (this.retryTimer || this.lifetime.signal.aborted) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.kick(); }, followThroughPolicy.retryDelayMs);
    this.retryTimer.unref();
  }
  async suspend() { this.suspended = true; await this.running; }
  resumeScheduling() { this.suspended = false; this.kick(); }
  async close() { if (this.retryTimer) clearTimeout(this.retryTimer); this.lifetime.abort(); await this.running; }
}
