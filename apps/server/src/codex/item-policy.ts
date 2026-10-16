import { ModelError } from '../models/json.ts';

const allowed = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'dynamicToolCall', 'contextCompaction']);

/** Metadata can evolve without admitting Codex's own tools as Ada operations. */
export function assertCodexItemTypes(types: string[]) {
  const rejected = [...new Set(types.filter(type => !allowed.has(type)))];
  if (!rejected.length) return;
  const names = rejected.slice(0, 8).map(type => /^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(type) ? type : 'unknown').join(', ');
  throw new ModelError('codex_boundary', `Codex used an unsupported item: ${names}. No Ada action was admitted from this response. Retry after checking the Codex connection.`);
}
