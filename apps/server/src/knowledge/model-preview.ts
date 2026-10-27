import { ModelError } from '../models/json.ts';
import type { RecallReceipt } from '../../../../packages/protocol/src/retrieval.ts';
import { recallForModel } from './recall-presentation.ts';

const previewPolicy = {
  // Narrow prose before discarding identities. Empty prose still leaves exact lookups.
  textCharacterLimits: [1024, 512, 256, 128, 32, 0],
  // Keep at least one record; the caller must narrow its query if identities alone overflow.
  entryCountLimits: [8, 4, 2, 1],
} as const;

const prose = new Set(['text', 'content', 'summary', 'goal', 'label', 'description', 'reason', 'qualification', 'waitReason', 'error', 'message', 'quote', 'query']);
const optionalArrays = new Set(['items', 'candidates', 'guidance', 'observations', 'progress', 'claims', 'records', 'interpretations', 'passages', 'gaps', 'facets', 'references', 'unreadDependencies', 'hydrationOmissions']);
const lookup: Record<string, string> = {
  conversation_history: 'Use conversation_history with the query, direction and nextCursor to read omitted entries. Text previews retain commandId and sequence. Search knowledge for the original source text and inspect its exact revision for longer evidence.',
  search_knowledge: 'Use inspect_knowledge with exact recordId, revisionId and passage offsets to read original evidence. Search again with directIds for omitted candidates.',
  inspect_knowledge: 'Use inspect_knowledge with the exact recordId, revisionId and nextOffset as start to continue reading that record. Its kind and origin still apply; a derived record is not original source evidence.',
  inspect_task_experience: 'Use inspect_task_experience with taskId and nextCursor as after to read omitted observations. Inspect exact knowledge revisions for evidence.',
  inspect_knowledge_evidence: 'Use inspect_knowledge_evidence with recordId and inspect_knowledge with exact recordId and revisionId to read original evidence.',
  inspect_task_progress: 'Use inspect_task_progress with taskId to refresh status. Progress previews are observations, not proof of completion.',
  inspect_schedules: 'Use inspect_schedules with scheduleId to inspect an omitted schedule, or continue with nextCursor.',
};
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? 'null');
function preview(text: string, limit: number) {
  let end = Math.min(text.length, limit);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end--;
  return text.slice(0, end);
}

function project(value: unknown, textLimit: number, entryLimit: number, preserveQualifications = false): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => project(item, textLimit, entryLimit, preserveQualifications));
  let original = value as Record<string, unknown>;
  if (original.scope && Array.isArray(original.facets) && Array.isArray(original.evidence) && Array.isArray(original.gaps) && original.budget && original.spent && original.stopReason && original.checkedAt) {
    return project(recallForModel(original as RecallReceipt), textLimit, entryLimit, preserveQualifications);
  }
  const content = original.content as Record<string, unknown> | undefined;
  if (original.recordPreview !== true && (original.kind === 'source' || original.kind === 'statement') && typeof original.recordId === 'string' && typeof original.revisionId === 'string' && typeof content?.text === 'string' && content.text.length > textLimit) {
    original = { ...original, content: { ...content, text: '' }, ...(original.kind === 'source' ? { sourceTextOmitted: true } : { textOmitted: true }),
      sourceInspection: { recordId: original.recordId, revisionId: original.revisionId, start: 0, totalLength: content.text.length, offsetUnit: 'utf16' },
      passages: original.passages ?? [{ recordId: original.recordId, revisionId: original.revisionId, start: 0, end: content.text.length,
        text: content.text, totalLength: content.text.length, complete: true, offsetUnit: 'utf16' }] };
  }
  const result: Record<string, unknown> = {};
  const omissions: Record<string, number> = {};
  const passage = typeof original.recordId === 'string' && typeof original.revisionId === 'string' &&
    typeof original.start === 'number' && typeof original.end === 'number' && typeof original.text === 'string';
  for (const [key, child] of Object.entries(original)) {
    if (preserveQualifications && ['scope', 'qualification', 'textContext'].includes(key)) result[key] = child;
    else if (typeof child === 'string' && prose.has(key) && child.length > textLimit) {
      result[key] = preview(child, textLimit);
      result[`${key}Truncated`] = true;
      result.previewTruncated = true;
    } else if (Array.isArray(child) && optionalArrays.has(key) && child.length > entryLimit) {
      result[key] = child.slice(0, entryLimit).map(item => project(item, textLimit, entryLimit, preserveQualifications));
      const marker = `${key}Omitted`, previous = original[marker];
      omissions[marker] = child.length - entryLimit + (typeof previous === 'number' && Number.isSafeInteger(previous) && previous >= 0 ? previous : 0);
      result.previewTruncated = true;
    } else result[key] = project(child, textLimit, entryLimit, preserveQualifications);
  }
  Object.assign(result, omissions);
  if (passage && result.textTruncated) {
    const end = Number(original.start) + String(result.text).length;
    result.end = end; result.complete = false; result.originalEnd = original.originalEnd ?? original.end; result.nextOffset = end;
    result.sourceInspection = { recordId: original.recordId, revisionId: original.revisionId, start: end, end: result.originalEnd, offsetUnit: 'utf16' };
  }
  if (result.itemsOmitted && Array.isArray(result.items)) {
    const last = result.items.at(-1) as Record<string, unknown> | undefined;
    if (typeof last?.sequence === 'number') result.nextCursor = last.sequence;
  }
  if (result.observationsOmitted && Array.isArray(result.observations)) {
    const last = result.observations.at(-1) as Record<string, unknown> | undefined;
    if (typeof last?.cursor === 'number') result.nextCursor = last.cursor;
  }
  if (Array.isArray(result.passages) && result.passages.length) {
    const first = result.passages[0] as Record<string, unknown>;
    if (first.previewTruncated) result.nextOffset = first.nextOffset;
  }
  if ((result.candidatesOmitted || result.guidanceOmitted) && result.coverage && typeof result.coverage === 'object') {
    result.coverage = { ...result.coverage, limited: true, previewLimited: true };
  }
  return result;
}

/** Canonical results stay retained; models receive inspectable previews. */
export function boundedModelToolResult(toolName: string, value: unknown, maxBytes: number, options: { preserveEntries?: boolean; softBudget?: boolean; preserveQualifications?: boolean } = {}): unknown {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new ModelError('invalid_request', 'Invalid model tool result budget.');
  if (bytes(value) <= maxBytes) return value;
  const retrieval = lookup[toolName];
  if (!retrieval) throw new ModelError('input_limit', 'The tool result exceeds the available model context.');
  const originalBytes = bytes(value);
  let minimum: unknown;
  for (const text of previewPolicy.textCharacterLimits) {
    for (const entries of options.preserveEntries ? [Number.POSITIVE_INFINITY] : previewPolicy.entryCountLimits) {
      const projected = project(value, text, entries, options.preserveQualifications);
      const result = projected && typeof projected === 'object' && !Array.isArray(projected)
        ? { ...projected, toolResultPreview: true, originalBytes, retrieval }
        : { value: projected, toolResultPreview: true, originalBytes, retrieval };
      minimum = result;
      if (bytes(result) <= maxBytes) return result;
    }
  }
  if (options.preserveEntries && options.softBudget) return { ...(minimum as Record<string, unknown>),
    previewBudgetExceeded: true, minimumReferenceBytes: bytes(minimum) };
  throw new ModelError('input_limit', 'The tool result references exceed the available model context. Narrow the lookup before continuing.');
}
