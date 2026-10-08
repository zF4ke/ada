import type Database from 'better-sqlite3';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { MemoryReviewPolicy, MemoryReviewCadence } from '../../../../packages/protocol/src/memory-reviews.ts';

export const reviewScheduling = { pollMilliseconds: 5000, maximumIntervalSeconds: 86400, maximumRevisitSeconds: 604800,
  maximumTriggers: 20, maximumModelCalls: 80, sourcePreviewCharacters: 1500 } as const;

export function validateReviewPolicy(value: unknown): MemoryReviewPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommandError('invalid_input', 'Choose the memory review cadence and limits.');
  const settings = value as Record<string, unknown>;
  const ranges = { minimumIntervalSeconds: [30, reviewScheduling.maximumIntervalSeconds], idleSeconds: [0, 3600],
    revisitIntervalSeconds: [3600, reviewScheduling.maximumRevisitSeconds], maxTriggers: [1, reviewScheduling.maximumTriggers], maxModelCalls: [1, reviewScheduling.maximumModelCalls] };
  if (Object.keys(settings).length !== Object.keys(ranges).length || Object.entries(ranges).some(([key, [minimum, maximum]]) =>
    !Number.isSafeInteger(settings[key]) || Number(settings[key]) < minimum! || Number(settings[key]) > maximum!))
    throw new CommandError('invalid_input', 'Review intervals or batch limits are outside their supported range.');
  return settings as MemoryReviewPolicy;
}

/** Stores scheduling deadlines separately from the retained evidence and task receipts. */
export class ReviewPolicy {
  constructor(private readonly db: Database.Database) {}
  read() {
    const row = this.db.prepare('SELECT settings,last_started_at AS lastStartedAt,next_revisit_at AS nextRevisitAt FROM memory_review_policy WHERE id=1').get() as
      { settings: string; lastStartedAt: string | null; nextRevisitAt: string };
    return { policy: validateReviewPolicy(JSON.parse(row.settings)), lastStartedAt: row.lastStartedAt, nextRevisitAt: row.nextRevisitAt };
  }
  configure(value: unknown, now = Date.now()) {
    const policy = validateReviewPolicy(value), current = this.read();
    const nextRevisitAt = new Date(now + policy.revisitIntervalSeconds * 1000).toISOString();
    this.db.prepare('UPDATE memory_review_policy SET settings=?,next_revisit_at=? WHERE id=1').run(JSON.stringify(policy),
      current.policy.revisitIntervalSeconds === policy.revisitIntervalSeconds ? current.nextRevisitAt : nextRevisitAt);
  }
  ownerActive() {
    return Boolean(this.db.prepare("SELECT 1 FROM input_command WHERE handling IN ('pending','interpreting') UNION SELECT 1 FROM task WHERE purpose='owner' AND intent='run' AND status IN ('ready','running','recovering') LIMIT 1").get());
  }
  deadline() {
    const current = this.read();
    const latest = this.db.prepare('SELECT received_at AS at FROM input_command ORDER BY rowid DESC LIMIT 1').get() as { at: string } | undefined;
    return Math.max(current.lastStartedAt ? Date.parse(current.lastStartedAt) + current.policy.minimumIntervalSeconds * 1000 : 0,
      latest?.at ? Date.parse(latest.at) + current.policy.idleSeconds * 1000 : 0);
  }
  started(seeds: { recordId: string; revisionId: string }[], now: number, revisit: boolean) {
    const at = new Date(now).toISOString(), { policy } = this.read();
    this.db.prepare('UPDATE memory_review_policy SET last_started_at=? WHERE id=1').run(at);
    if (revisit) this.db.prepare('UPDATE memory_review_policy SET next_revisit_at=? WHERE id=1').run(new Date(now + policy.revisitIntervalSeconds * 1000).toISOString());
    const visit = this.db.prepare('INSERT INTO memory_review_visit VALUES(?,?,?) ON CONFLICT(record_id) DO UPDATE SET revision_id=excluded.revision_id,last_queued_at=excluded.last_queued_at');
    for (const seed of seeds) visit.run(seed.recordId, seed.revisionId, at);
  }
  cadence(enabled: boolean): MemoryReviewCadence {
    const current = this.read();
    const active = this.db.prepare("SELECT status,intent FROM task WHERE purpose='memory-review' AND status NOT IN ('completed','failed','stopped') ORDER BY created_at LIMIT 1").get() as { status: string; intent: string } | undefined;
    const pending = this.db.prepare('SELECT count(*) AS count FROM memory_review_pending p JOIN knowledge_record k ON k.record_id=p.record_id AND k.current_revision_id=p.revision_id AND k.deleted_at IS NULL').get() as { count: number };
    return { state: !enabled ? 'paused' : this.ownerActive() ? 'owner-active' : active?.status === 'running' ? 'reviewing' : active?.status === 'waiting' || active?.intent === 'pause' ? 'blocked' : active ? 'queued' : 'idle',
      lastStartedAt: current.lastStartedAt, nextReviewAt: new Date(Math.max(Date.now(), this.deadline())).toISOString(), nextRevisitAt: current.nextRevisitAt, pendingRecords: pending.count };
  }
}
