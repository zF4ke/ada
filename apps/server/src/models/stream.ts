import type { ModelUsage } from '../../../../packages/protocol/src/models.ts';

export type ModelStreamEvent =
  | { kind: 'native-public-web'; evidence: import('../../../../packages/protocol/src/models.ts').NativePublicWebEvidence }
  | { kind: 'thinking'; text: string; thinkingKind: 'reasoning' | 'summary'; truncated?: boolean }
  | { kind: 'progress'; phase: 'reasoning' | 'responding' | 'tool-proposal' }
  | { kind: 'identity'; id: string }
  | { kind: 'text'; text: string }
  | { kind: 'usage'; usage: ModelUsage }
  | { kind: 'result'; status: 'complete' | 'limited' | 'refused'; finishReason: string; nativeFinishReason?: string; servedModel?: string; continuation: Record<string, unknown>; tools: { id: string; name: string; arguments: Record<string, unknown> }[] };
export const unknownUsage = (): ModelUsage => ({ inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' });
export function mergeUsage(previous: ModelUsage, next: ModelUsage): ModelUsage {
  const cost = next.accountingError ? null : next.cost ?? previous.cost;
  return { ...previous, ...next, inputTokens: next.inputTokens ?? previous.inputTokens, outputTokens: next.outputTokens ?? previous.outputTokens,
    ...(next.accountingError ? { costDecimal: undefined } : {}), cost, accounting: cost === null ? 'unknown' : 'observed' };
}
