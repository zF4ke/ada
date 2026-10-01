import type { KnowledgePassage } from '../../../../packages/protocol/src/retrieval.ts';
import type { ChatMessage } from '../models/request.ts';

/** The current context carries evidence; old selection results need only their exact receipt. */
export function contextHistoryForModel(messages: ChatMessage[]): ChatMessage[] {
  const selections = new Set(messages.flatMap(message => message.tool_calls?.filter(call => call.function.name === 'select_knowledge').map(call => call.id) ?? []));
  return messages.map(message => {
    if (message.role !== 'tool' || !message.tool_call_id || !selections.has(message.tool_call_id) || typeof message.content !== 'string') return message;
    let value;
    try { value = JSON.parse(message.content); } catch { return message; }
    if (!value?.decision || !Array.isArray(value.records) || typeof value.id !== 'string') return message;
    return { ...message, content: JSON.stringify({ id: value.id, taskId: value.taskId, taskRevision: value.taskRevision,
      reviewedSequence: value.reviewedSequence, ready: value.ready, decision: value.decision,
      records: value.records.map((record: { recordId: string; revisionId: string }) => ({ recordId: record.recordId, revisionId: record.revisionId })),
      evidenceLocation: 'Current knowledge context and inspect_knowledge by exact revision. The full activation is retained in persistence.' }) };
  });
}

/** Model context carries exact excerpts; canonical source bodies stay inspectable in persistence. */
export function knowledgeForModel(value: unknown): unknown {
  const passages = new Map<string, KnowledgePassage[]>();
  function collect(item: unknown) {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) { for (const child of item) collect(child); return; }
    const object = item as Record<string, unknown>;
    if (Array.isArray(object.passages)) for (const passage of object.passages as KnowledgePassage[]) {
      const existing = passages.get(passage.revisionId) ?? [];
      if (!existing.some(prior => prior.start === passage.start && prior.end === passage.end)) existing.push(passage);
      passages.set(passage.revisionId, existing);
    }
    for (const child of Object.values(object)) collect(child);
  }
  collect(value);
  function project(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map(project);
    const object = item as Record<string, unknown>, content = object.content as Record<string, unknown> | undefined;
    const slices = typeof object.revisionId === 'string' ? passages.get(object.revisionId) : undefined;
    if (object.kind === 'source' && content?.kind === 'source' && typeof content.text === 'string' && content.text.length > 6000 && slices?.length) {
      return { ...object, content: { ...content, text: '' }, sourceTextOmitted: true, passages: slices,
        sourceInspection: { recordId: object.recordId, revisionId: object.revisionId, totalLength: content.text.length, offsetUnit: 'utf16' } };
    }
    return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, project(child)]));
  }
  return project(value);
}
