import type { ScheduleOccurrence } from '../../../../packages/protocol/src/schedules.ts';

export class ScheduleScheduler {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private suspended = false;
  private closed = false;
  constructor(private readonly fire: () => Promise<ScheduleOccurrence[]>, private readonly changed: () => Promise<void> | void) {}
  start() {
    if (this.closed || this.suspended || this.running || this.timer) return;
    this.running = this.tick().finally(() => {
      this.running = undefined;
      if (!this.closed && !this.suspended) this.timer = setTimeout(() => { this.timer = undefined; this.start(); }, 1000);
    });
  }
  private async tick() {
    try { if ((await this.fire()).length) await this.changed(); }
    catch { /* The committed occurrence receipt prevents repeats after a temporary failure. */ }
  }
  async suspend() { this.suspended = true; if (this.timer) clearTimeout(this.timer); this.timer = undefined; await this.running; }
  resume() { this.suspended = false; this.start(); }
  async close() { this.closed = true; await this.suspend(); }
}
