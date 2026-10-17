import type { Persistence } from '../persistence.ts';

export function taskWaitResult(args: Record<string, unknown>, admittedAt: string) {
  if (!Number.isInteger(args.seconds) || Number(args.seconds) < 1 || Number(args.seconds) > 300 ||
      typeof args.reason !== 'string' || !args.reason.trim() || args.reason.length > 240 || !Number.isFinite(Date.parse(admittedAt))) throw new Error('Choose a wait of 1 to 300 seconds and a short reason.');
  return { wakeAt: new Date(Date.parse(admittedAt) + Number(args.seconds) * 1000).toISOString(), reason: args.reason,
    informationChanged: false, instruction: 'The timer does not establish new activity. Re-observe the authorized source before acting. Do not reuse an earlier interactive screen observation.' };
}

/** Deadlines live in retained continuations. This timer only wakes eligible tasks. */
export class TaskWakeups {
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private dirty = false;
  private closed = false;
  constructor(private readonly persistence: Persistence, private readonly changed: () => void, private readonly fault: (error: unknown) => void) {}
  refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.dirty = true;
    if (this.pending) return this.pending;
    this.pending = this.update().finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async update() {
    while (this.dirty && !this.closed) {
      this.dirty = false; clearTimeout(this.timer); this.timer = undefined;
      const waits = await this.persistence.work('timedWaits');
      if (this.closed) return;
      let next = Infinity, changed = false;
      for (const task of waits) {
        const due = Date.parse(task.wakeAt);
        if (!Number.isFinite(due)) continue;
        if (due <= Date.now()) {
          if (await this.persistence.work('wakeTimed', task.id, task.revision)) changed = true;
          else next = Math.min(next, Date.now() + 1000);
        } else next = Math.min(next, due);
      }
      if (changed && !this.closed) this.changed();
      if (!this.closed && Number.isFinite(next)) {
        this.timer = setTimeout(() => { void this.refresh().catch(this.fault); }, Math.max(1, Math.min(300_000, next - Date.now())));
        this.timer.unref();
      }
    }
  }
  async close() { this.closed = true; clearTimeout(this.timer); await this.pending; }
}
