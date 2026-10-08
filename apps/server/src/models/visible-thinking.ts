import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

export const visibleThinkingPolicy = { maximumCharacters: 128 * 1024 } as const;
export type VisibleThinking = NonNullable<ModelAttempt['thinking']>;

/** Only documented plaintext fields become display text. Continuation blocks stay untouched. */
export function visibleThinking(delta: Record<string, unknown>, reasoningContent = false): Omit<VisibleThinking, 'truncated'> | undefined {
  if (typeof delta.reasoning === 'string' && delta.reasoning) return { text: delta.reasoning, kind: 'reasoning' };
  if (reasoningContent && typeof delta.reasoning_content === 'string' && delta.reasoning_content) return { text: delta.reasoning_content, kind: 'reasoning' };
  const parts = (Array.isArray(delta.reasoning_details) ? delta.reasoning_details : []).flatMap<Omit<VisibleThinking, 'truncated'>>(item => {
    if (!item || typeof item !== 'object') return [];
    const detail = item as Record<string, unknown>;
    if (detail.type === 'reasoning.text' && typeof detail.text === 'string') return [{ text: detail.text, kind: 'reasoning' as const }];
    if (detail.type === 'reasoning.summary' && typeof detail.summary === 'string') return [{ text: detail.summary, kind: 'summary' as const }];
    return [];
  });
  if (!parts.length) return undefined;
  return { text: parts.map(part => part.text).join(''), kind: parts.some(part => part.kind === 'reasoning') ? 'reasoning' : 'summary' };
}

export function appendThinking(current: VisibleThinking | undefined, next: VisibleThinking): VisibleThinking {
  const remaining = Math.max(0, visibleThinkingPolicy.maximumCharacters - (current?.text.length ?? 0));
  return { text: (current?.text ?? '') + next.text.slice(0, remaining), kind: current?.kind === 'reasoning' || next.kind === 'reasoning' ? 'reasoning' : 'summary',
    ...(current?.truncated || next.truncated || next.text.length > remaining ? { truncated: true } : {}) };
}
