import { randomUUID } from 'node:crypto';
import type { Persistence } from '../persistence.ts';
import type { ToolExecution } from './tools.ts';
import { liveProcessEffect } from './process-effect.ts';

/** Journals process termination independently of the model's current worker claim. */
export class OperationObservations {
  private readonly pending = new Map<string, Promise<void>>();
  constructor(private readonly persistence: Persistence, private readonly changed: () => Promise<void>,
    private readonly failed: (error: unknown) => void) {}

  watch(attemptId: string, terminal: Promise<ToolExecution>) {
    if (this.pending.has(attemptId)) return;
    const pending = terminal.then(async result => {
      const attempt = await this.persistence.work('attempt', attemptId);
      if (!attempt || !liveProcessEffect(attempt)) return;
      await this.persistence.work('observe', { id: randomUUID(), attemptId, outcome: result.outcome,
        released: result.released, result: result.value });
      await this.changed();
    }).catch(this.failed).finally(() => this.pending.delete(attemptId));
    this.pending.set(attemptId, pending);
  }

  async drain() { await Promise.all([...this.pending.values()]); }
  async settle(attemptId: string) { await this.pending.get(attemptId); }
}
