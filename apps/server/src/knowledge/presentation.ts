import { recallForModel } from './recall-presentation.ts';
import type { RecallReceipt } from '../../../../packages/protocol/src/retrieval.ts';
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

/** An explicit range read already has its own inspection bound and next cursor. */
export function knowledgeToolResultForModel(name: string, value: unknown): unknown {
  return name === 'inspect_knowledge' ? value : knowledgeForModel(value);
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
      if (!existing.some(prior => prior.recordId === passage.recordId && prior.start === passage.start && prior.end === passage.end && prior.text === passage.text)) existing.push(passage);
      passages.set(passage.revisionId, existing);
    }
    for (const child of Object.values(object)) collect(child);
  }
  collect(value);
  // Retrieval can supply several long matching spans per source. Repeating those
  // spans on every turn must not consume the capacity needed for actual work.
  // Originals and authority checks stay in persistence; this is only a preview.
  const distinctPassages = new Set([...passages.values()].flat().map(passage =>
    JSON.stringify([passage.recordId, passage.revisionId, passage.start, passage.end, passage.text])));
  const passageLimit = Math.max(1, Math.min(4000, Math.floor(64000 / Math.max(1, distinctPassages.size))));
  const seenPassages = new Map<string, string>();
  const seenRecords = new Map<string, string>();
  function project(item: unknown, location = '$'): unknown {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map((child, index) => project(child, `${location}[${index}]`));
    let object = item as Record<string, unknown>;
    if (object.scope && object.facets && object.evidence && object.budget && object.spent && object.stopReason && object.checkedAt) return recallForModel(object as RecallReceipt);
    const content = object.content as Record<string, unknown> | undefined;
    // Match the entire supplied record, not merely its identity. Two views of
    // the same revision can carry different passages or qualifications.
    if (typeof object.recordId === 'string' && typeof object.revisionId === 'string' && typeof object.kind === 'string' && content?.kind === object.kind) {
      const key = JSON.stringify(object), previous = seenRecords.get(key);
      if (previous) return { kind: object.kind, recordId: object.recordId, revisionId: object.revisionId, recordOmitted: true, recordLocation: previous };
      seenRecords.set(key, location);
    }
    if (typeof object.recordId === 'string' && typeof object.revisionId === 'string' && typeof object.start === 'number' && typeof object.end === 'number' && typeof object.text === 'string') {
      const key = JSON.stringify([object.recordId, object.revisionId, object.start, object.end, object.text]);
      const previous = seenPassages.get(key);
      let supplied = object;
      if (object.text.length > passageLimit) {
        let length = passageLimit;
        if (/[\uD800-\uDBFF]/.test(object.text[length - 1]!) && /[\uDC00-\uDFFF]/.test(object.text[length]!)) length--;
        const end = object.start + length;
        supplied = { ...object, text: object.text.slice(0, length), end, complete: false, previewTruncated: true,
          originalEnd: object.end, nextOffset: end,
          sourceInspection: { recordId: object.recordId, revisionId: object.revisionId, start: end, end: object.end, offsetUnit: 'utf16' } };
      }
      if (previous) return { ...supplied, text: '', textOmitted: true, textLocation: previous };
      seenPassages.set(key, `${location}.text`);
      if (supplied !== object) return supplied;
    }
    const slices = typeof object.revisionId === 'string' ? passages.get(object.revisionId) : undefined;
    if (object.kind === 'source' && content?.kind === 'source' && typeof content.text === 'string' && content.text.length > passageLimit && slices?.length) {
      object = { ...object, content: { ...content, text: '' }, sourceTextOmitted: true, passages: slices,
        sourceInspection: { recordId: object.recordId, revisionId: object.revisionId, totalLength: content.text.length, offsetUnit: 'utf16' } };
    }
    return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, project(child, `${location}.${key}`)]));
  }
  return project(value);
}
