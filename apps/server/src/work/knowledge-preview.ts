import type { ChatMessage } from '../models/request.ts';
import { ModelError } from '../models/json.ts';
import { boundedModelToolResult } from '../knowledge/model-preview.ts';

export const taskKnowledgePolicy = {
  // One lookup-sized working set, independent of the model's maximum capacity.
  maximumKnowledgeBytes: 64 * 1024,
  preferredInputTokens: 64 * 1024,
} as const;

const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function offerCards(value: unknown): unknown {
  const knowledge = object(value), offer = object(knowledge?.knowledgeOffer), candidates = object(offer?.candidates);
  if (!knowledge || !offer || !candidates) return value;
  const cards = (items: unknown) => !Array.isArray(items) ? items : items.map(item => {
    const candidate = object(item), record = object(candidate?.record), content = object(record?.content);
    if (!candidate || !record || !content || typeof record.recordId !== 'string' || typeof record.revisionId !== 'string') return item;
    // Candidate cards describe what can be inspected. Lifecycle metadata and full
    // quotation bodies are retained in the offer, not replayed to rank each hit.
    const links = Array.isArray(record.links) ? record.links.map(link => {
      const entry = object(link), span = object(entry?.span);
      return entry ? { recordId: entry.recordId, revisionId: entry.revisionId, role: entry.role,
        ...(span ? { span: { start: span.start, end: span.end }, quoteOmitted: true } : {}) } : link;
    }) : record.links;
    return { ...candidate, record: { recordId: record.recordId, revisionId: record.revisionId, kind: record.kind,
      origin: record.origin, status: record.status, needsReview: record.needsReview, validFrom: record.validFrom, validUntil: record.validUntil,
      ...(record.validity ? { validity: record.validity } : {}),
      content, links, recordPreview: true,
      retrieval: { tool: 'inspect_knowledge', recordId: record.recordId, revisionId: record.revisionId } } };
  });
  return { ...knowledge, knowledgeOffer: { ...offer, candidates: { ...candidates,
    guidance: cards(candidates.guidance), candidates: cards(candidates.candidates) } } };
}

/** Keep every offered identity, dependency and review sequence; shorten optional prose only. */
export function projectTaskKnowledge<T extends { messages: ChatMessage[] }>(request: T): T {
  const message = request.messages.at(-1);
  if (message?.role !== 'user' || typeof message.content !== 'string') return request;
  let context: Record<string, unknown>;
  try { context = JSON.parse(message.content); } catch { return request; }
  if (!context || !context.clock || !context.knowledge) return request;
  if (Buffer.byteLength(JSON.stringify(context.knowledge)) <= taskKnowledgePolicy.maximumKnowledgeBytes) return request;
  let knowledge: unknown;
  try {
    knowledge = boundedModelToolResult('search_knowledge', offerCards(context.knowledge), taskKnowledgePolicy.maximumKnowledgeBytes, { preserveEntries: true, softBudget: true });
  } catch (error) {
    // A dense graph can need more room for exact identities alone. The hard capacity
    // planner handles that case; a preferred working size is not an authority limit.
    if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error;
    return request;
  }
  return { ...request, messages: [...request.messages.slice(0, -1), { ...message,
    content: JSON.stringify({ ...context, knowledge }) }] };
}
