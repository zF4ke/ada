import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { isCliModel, isCodexModel, isLocalModel, zenChoice, type ModelAttempt, type ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { mergeUsage } from './stream.ts';

export type AccountingState = { attempts: number; nextLookupAt: string; error?: string; conflict?: boolean; confirmations?: number };
export type AccountingReport = { sequence: number; observedAt: string; origin: 'stream' | 'generation'; usage: ModelUsage };
export type AccountingRequest =
  | { method: 'due'; now: string }
  | { method: 'report'; id: string; usage?: ModelUsage; error?: string; retryAfterMs?: number; now: string }
  | { method: 'backoff' }
  | { method: 'history'; id: string; before?: number };

export function supportsAccounting(attempt: ModelAttempt) {
  return !isLocalModel(attempt.model) && !isCodexModel(attempt.model) && !isCliModel(attempt.model) && attempt.model !== zenChoice.id && Boolean(attempt.providerId);
}

/** Updates only accounting fields on the current attempt, preserving output and deletion receipts. */
export class AccountingStore {
  constructor(private readonly database: Database.Database) {}
  private read(id: string): ModelAttempt | undefined {
    const row = this.database.prepare('SELECT value FROM model_attempt WHERE attempt_id=?').get(id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : undefined;
  }
  private evidence(id: string, usage: ModelUsage, origin: AccountingReport['origin'], now: string) {
    const value = JSON.stringify(usage), fingerprint = createHash('sha256').update(value).digest('hex');
    this.database.prepare('INSERT OR IGNORE INTO model_accounting_report(attempt_id,fingerprint,observed_at,origin,usage_json) VALUES(?,?,?,?,?)').run(id, fingerprint, now, origin, value);
  }
  due(now: string): ModelAttempt[] {
    return (this.database.prepare(`SELECT value FROM model_attempt WHERE json_extract(value,'$.accountingPending')=1
      AND json_extract(value,'$.status')<>'running' AND json_extract(value,'$.endedAt') IS NOT NULL
      AND coalesce(json_extract(value,'$.accounting.nextLookupAt'),'')<=?
      ORDER BY coalesce(json_extract(value,'$.accounting.nextLookupAt'),'') LIMIT 20`).all(now) as { value: string }[]).map(row => JSON.parse(row.value));
  }
  backoff() { return (this.database.prepare("SELECT next_lookup_at AS nextLookupAt FROM model_accounting_backoff WHERE provider='openrouter'").get() as { nextLookupAt: string } | undefined)?.nextLookupAt ?? null; }
  report(id: string, usage: ModelUsage | undefined, error: string | undefined, now: string, retryAfterMs = 0): ModelAttempt | undefined {
    return this.database.transaction(() => {
      const attempt = this.read(id);
      if (!attempt || !supportsAccounting(attempt) || attempt.status === 'running' || !attempt.endedAt) return attempt;
      const previous: AccountingState = attempt.accounting ?? { attempts: 0, nextLookupAt: now };
      const attempts = previous.attempts + 1;
      // Keep the original stream evidence even when a later report contradicts it.
      if (previous.attempts === 0) this.evidence(id, attempt.usage, 'stream', attempt.endedAt ?? now);
      if (usage) this.evidence(id, usage, 'generation', now);
      const conflict = previous.conflict || Boolean(usage?.cost !== null && usage?.cost !== undefined && attempt.usage.cost !== null && usage.cost !== attempt.usage.cost);
      const confirmed = usage?.accounting === 'observed' && typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0;
      const confirmations = confirmed ? (previous.confirmations ?? 0) + 1 : previous.confirmations ?? 0;
      if (usage) attempt.usage = mergeUsage(attempt.usage, usage);
      if (conflict) attempt.usage = { ...attempt.usage, cost: null, costDecimal: undefined, accounting: 'unknown', accountingError: 'Provider cost reports disagree. The reports are retained for review.' };
      const providerDelay = Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0 ? retryAfterMs : 0;
      const retryDelay = Math.max(providerDelay, confirmed ? 60_000 : Math.min(3_600_000, 30_000 * 2 ** Math.min(attempts - 1, 7)));
      attempt.accounting = { attempts, nextLookupAt: new Date(Date.parse(now) + retryDelay).toISOString(), confirmations,
        ...(conflict ? { conflict: true } : {}), ...(error ? { error } : {}) };
      // One confirmation is checked once more for a delayed correction. Conflicts remain visibly unresolved.
      attempt.accountingPending = !conflict && (!confirmed || confirmations < 2);
      if (error === 'authentication' || error === 'rate_limited' || error === 'credit_exhausted') this.database.prepare("INSERT INTO model_accounting_backoff VALUES('openrouter',?) ON CONFLICT(provider) DO UPDATE SET next_lookup_at=max(next_lookup_at,excluded.next_lookup_at)").run(new Date(Date.parse(now) + Math.max(providerDelay, 60_000)).toISOString());
      this.database.prepare('UPDATE model_attempt SET value=? WHERE attempt_id=?').run(JSON.stringify(attempt), id);
      return attempt;
    })();
  }
  history(id: string, before = Number.MAX_SAFE_INTEGER) {
    const rows = this.database.prepare('SELECT sequence,observed_at AS observedAt,origin,usage_json AS usage FROM model_accounting_report WHERE attempt_id=? AND sequence<? ORDER BY sequence DESC LIMIT 101').all(id, before) as (Omit<AccountingReport, 'usage'> & { usage: string })[];
    return { reports: rows.slice(0, 100).map(row => ({ ...row, usage: JSON.parse(row.usage) as ModelUsage })), olderCursor: rows.length > 100 ? rows[99]!.sequence : null };
  }
}
export function executeAccounting(store: AccountingStore, request: AccountingRequest) {
  switch (request.method) {
    case 'due': return store.due(request.now);
    case 'report': return store.report(request.id, request.usage, request.error, request.now, request.retryAfterMs);
    case 'backoff': return store.backoff();
    case 'history': return store.history(request.id, request.before);
  }
}
