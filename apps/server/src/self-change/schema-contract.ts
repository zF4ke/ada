import { createHash } from 'node:crypto';
export type SchemaMigration = { version: 1; from: number; to: number; forward: string[]; reverse: string[] };
export const schemaMigrationIdentity = (plan: unknown) => createHash('sha256').update(JSON.stringify(parseSchemaMigration(plan))).digest('hex');
export type MigrationDirection = 'forward' | 'reverse';

export function parseSchemaMigration(value: unknown): SchemaMigration {
  const plan = value as SchemaMigration;
  if (!plan || plan.version !== 1 || !Number.isSafeInteger(plan.from) || !Number.isSafeInteger(plan.to) || plan.from < 1 || plan.to <= plan.from ||
      ![plan.forward, plan.reverse].every(list => Array.isArray(list) && list.length > 0 && list.length <= 1000 && list.every(sql => typeof sql === 'string' && sql.length > 0 && sql.length <= 1_000_000))) {
    throw new Error('Invalid schema migration contract.');
  }
  for (const statement of [...plan.forward, ...plan.reverse]) {
    const sql = statement.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '');
    // Each entry is prepared as one statement. Transaction and connection control belong to the runner.
    if (!/^(?:ALTER|CREATE|DROP|INSERT|UPDATE|DELETE|REPLACE|WITH)\b/i.test(sql)) throw new Error('Migration entries must be individual schema or data statements.');
  }
  return { version: 1, from: plan.from, to: plan.to, forward: [...plan.forward], reverse: [...plan.reverse] };
}

