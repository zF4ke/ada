import type { Persistence } from '../persistence.ts';
import { reviewScheduling } from './review-policy.ts';

/** Review scheduling shares owner task controls and yields while owner work can run. */
export class MemoryReviewScheduler {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private suspended = false;
  private closed = false;
  constructor(private readonly persistence: Persistence, private readonly model: () => string | undefined,
    private readonly refresh: () => Promise<void>, private readonly changed: () => void) {}
  start() {
    if (this.closed || this.suspended || this.running || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.running = this.tick().finally(() => { this.running = undefined; this.start(); });
    }, reviewScheduling.pollMilliseconds);
  }
  private async tick() {
    const model = this.model(); if (!model || this.closed || this.suspended) return;
    try {
      if (await this.persistence.reviews('poll', model)) { await this.refresh(); this.changed(); }
    } catch {
      // The durable cursor and task receipt remain; a temporary storage failure retries on the next tick.
    }
  }
  async suspend() { this.suspended = true; if (this.timer) clearTimeout(this.timer); this.timer = undefined; await this.running; }
  resume() { this.suspended = false; this.start(); }
  async close() { this.closed = true; await this.suspend(); }
}
