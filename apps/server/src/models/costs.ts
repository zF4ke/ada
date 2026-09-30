import type Database from 'better-sqlite3';
import type { CostSummary, CostTotal } from '../../../../packages/protocol/src/costs.ts';

const empty = (): CostTotal => ({ usd: 0, requests: 0, known: 0, pending: 0, unknown: 0 });
type Row = { model: string; startedAt: string; status: string; pending: number | null; cost: number | null; accounting: string; billing: string | null; conflict: number | null };

/** Read only accounting fields, never response text or native continuation data. */
export function summarizeCosts(database: Database.Database, dayStart: string, now = new Date()): CostSummary {
  const start = Date.parse(dayStart);
  if (!Number.isFinite(start) || start > now.getTime() || start < now.getTime() - 48 * 60 * 60 * 1000) throw new Error('Invalid day boundary.');
  const summary: CostSummary = { observedAt: now.toISOString(), since: null, dayStart: new Date(start).toISOString(), today: empty(), total: empty(), models: [] };
  const embeddings = new Set((database.prepare('SELECT DISTINCT model FROM embedding_generation').all() as { model: string }[]).map(row => row.model));
  const groups = new Map<string, CostTotal>();
  const rows = database.prepare(`SELECT json_extract(value,'$.model') AS model,
    json_extract(value,'$.startedAt') AS startedAt, json_extract(value,'$.status') AS status,
    json_extract(value,'$.accountingPending') AS pending, json_extract(value,'$.usage.cost') AS cost,
    json_extract(value,'$.usage.accounting') AS accounting, json_extract(value,'$.usage.billing') AS billing,
    json_extract(value,'$.accounting.conflict') AS conflict FROM model_attempt`).iterate() as Iterable<Row>;
  for (const row of rows) {
    if (!summary.since || row.startedAt < summary.since) summary.since = row.startedAt;
    const group = groups.get(row.model) ?? empty();
    groups.set(row.model, group);
    const totals = [summary.total, group];
    const timestamp = Date.parse(row.startedAt);
    if (timestamp >= start && timestamp <= now.getTime()) totals.push(summary.today);
    const known = row.accounting === 'observed' && typeof row.cost === 'number' && Number.isFinite(row.cost) && row.cost >= 0;
    const pending = row.status === 'running' || Boolean(row.pending);
    for (const total of totals) {
      total.requests++;
      if (row.billing === 'subscription') { total.subscription = (total.subscription ?? 0) + 1; if (pending) total.pending++; continue; }
      if (known) { total.usd += row.cost!; total.known++; }
      if (row.conflict) total.conflicts = (total.conflicts ?? 0) + 1;
      if (pending) total.pending++;
      else if (!known) {
        if (row.model.startsWith('opencode/') || row.model === 'muse-spark-1.3-contributor-free') total.unsupported = (total.unsupported ?? 0) + 1;
        else total.unknown++;
      }
    }
  }
  summary.models = [...groups].map(([model, total]) => ({ model, kind: embeddings.has(model) || model === 'openai/text-embedding-3-small' ? 'embedding' as const : 'chat' as const, total }))
    .sort((a, b) => b.total.usd - a.total.usd || a.model.localeCompare(b.model));
  summary.recent = (database.prepare(`SELECT attempt_id AS id,json_extract(value,'$.model') AS model,
    json_extract(value,'$.route.configuration.providers') AS providers,json_extract(value,'$.startedAt') AS startedAt,
    json_extract(value,'$.usage.cost') AS cost,json_extract(value,'$.accountingPending') AS pending,
    json_extract(value,'$.accounting.error') AS error,json_extract(value,'$.accounting.conflict') AS conflict FROM model_attempt ORDER BY rowid DESC LIMIT 50`).all() as { id: string; model: string; providers: string | null; startedAt: string; cost: number | null; pending: number | null; error: string | null; conflict: number | null }[]).map(row => ({ ...row, providers: row.providers ? JSON.parse(row.providers) : [], pending: Boolean(row.pending), error: row.error ?? undefined, conflict: Boolean(row.conflict) }));
  return summary;
}
