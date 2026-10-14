import { EventEmitter } from 'node:events';
import type { Persistence } from '../persistence.ts';
import type { ModelService } from '../models/service.ts';
import { waitForModelAttempt } from '../models/wait.ts';
import instructions from '../../../../resources/prompts/conversation-follow-through.md';
import identity from '../../../../resources/prompts/identity.md';
import writing from '../../../../resources/prompts/writing.md';

type Models = Pick<ModelService, 'invoke' | 'attempt'> & Partial<Pick<ModelService, 'settle'>>;
/** Task findings become conversation replies only after a revision-fenced commit. */
export class ConversationFollowThrough extends EventEmitter {
  private readonly lifetime = new AbortController();
  private running?: Promise<void>;
  private dirty = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private suspended = false;
  constructor(private readonly persistence: Pick<Persistence, 'interpretation'>, private readonly models: Models) { super(); }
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
      const job = await this.persistence.interpretation('prepareFollowThrough', `${instructions}\n${identity}\n${writing}`);
      if (!job) return;
      let result;
      try {
        result = await waitForModelAttempt(this.models, await this.models.invoke(job.request, this.lifetime.signal), this.lifetime.signal);
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        await this.persistence.interpretation('retryFollowThrough', job, String(error));
        this.scheduleRetry();
        this.emit('fault', error);
        return;
      }
      if (result.status !== 'complete' || !result.text?.trim() || result.text.length > 64_000 || result.tools?.length) {
        await this.persistence.interpretation('retryFollowThrough', job);
        this.scheduleRetry();
        this.emit('fault', new Error('The task answer did not complete. Its findings remain retained for retry.'));
        this.dirty = false;
        return;
      }
      if (this.suspended) return;
      if (await this.persistence.interpretation('commitFollowThrough', job, result.text)) this.emit('change');
    }
  }
  private scheduleRetry() {
    this.dirty = false;
    if (this.retryTimer || this.lifetime.signal.aborted) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.kick(); }, 5000);
    this.retryTimer.unref();
  }
  async suspend() { this.suspended = true; await this.running; }
  resumeScheduling() { this.suspended = false; this.kick(); }
  async close() { if (this.retryTimer) clearTimeout(this.retryTimer); this.lifetime.abort(); await this.running; }
}