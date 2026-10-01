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
  const seenPassages = new Map<string, { text: string; location: string }>();
  function project(item: unknown, location = '$'): unknown {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map((child, index) => project(child, `${location}[${index}]`));
    let object = item as Record<string, unknown>;
    const content = object.content as Record<string, unknown> | undefined;
    if (typeof object.recordId === 'string' && typeof object.revisionId === 'string' && typeof object.start === 'number' && typeof object.end === 'number' && typeof object.text === 'string') {
      const key = JSON.stringify([object.recordId, object.revisionId, object.start, object.end]);
      const previous = seenPassages.get(key);
      if (previous?.text === object.text) return { ...object, text: '', textOmitted: true, textLocation: previous.location };
      if (!previous) seenPassages.set(key, { text: object.text, location: `${location}.text` });
    }
    const slices = typeof object.revisionId === 'string' ? passages.get(object.revisionId) : undefined;
    if (object.kind === 'source' && content?.kind === 'source' && typeof content.text === 'string' && content.text.length > 6000 && slices?.length) {
      object = { ...object, content: { ...content, text: '' }, sourceTextOmitted: true, passages: slices,
        sourceInspection: { recordId: object.recordId, revisionId: object.revisionId, totalLength: content.text.length, offsetUnit: 'utf16' } };
    }
    return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, project(child, `${location}.${key}`)]));
  }
  return project(value);
}
