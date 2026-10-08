import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { ModelStreamEvent } from './stream.ts';

export const attemptProgressPolicy = { publishIntervalMs: 250 } as const;
const phaseOrder = { waiting: 0, reasoning: 1, responding: 2, 'tool-proposal': 3 } as const;

/** Coalesce stream writes while preserving immediate identity, billing and terminal updates. */
export class AttemptProgress {
  private publishedAt = -Infinity;
  constructor(private readonly attempt: ModelAttempt, private readonly now = () => Date.now()) {}
  observe(event: ModelStreamEvent): boolean {
    const time = this.now();
    const reported = event.kind === 'progress' ? event.phase : event.kind === 'text' ? 'responding' : undefined;
    const phase = reported && phaseOrder[reported] >= phaseOrder[this.attempt.progress?.phase ?? 'waiting'] ? reported : undefined;
    const changed = phase !== undefined && this.attempt.progress?.phase !== phase;
    if (phase) this.attempt.progress = { phase, updatedAt: new Date(time).toISOString() };
    const immediate = event.kind === 'identity' || event.kind === 'usage' || event.kind === 'result';
    if (!immediate && !changed && time - this.publishedAt < attemptProgressPolicy.publishIntervalMs) return false;
    this.publishedAt = time;
    return true;
  }
}
