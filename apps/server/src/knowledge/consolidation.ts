import Ajv from 'ajv';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeChange, KnowledgeContent, KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeStore } from './store.ts';
import { knowledgeContentSchema } from './content.ts';

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const reference = { type: 'object', additionalProperties: false, properties: { recordId: uuid, revisionId: uuid }, required: ['recordId', 'revisionId'] };
const interpretation = { oneOf: knowledgeContentSchema.oneOf.slice(0, 2) };
export const consolidationSchema = { type: 'object', properties: {}, oneOf: [
  { type: 'object', additionalProperties: false, properties: { action: { const: 'merge' }, records: { type: 'array', minItems: 2, maxItems: 20, items: reference },
    content: interpretation, rationale: { type: 'string', minLength: 1, maxLength: 64000 } }, required: ['action', 'records', 'content', 'rationale'] },
  { type: 'object', additionalProperties: false, properties: { action: { const: 'undo' }, recordId: uuid, revisionId: uuid,
    rationale: { type: 'string', minLength: 1, maxLength: 64000 } }, required: ['action', 'recordId', 'revisionId', 'rationale'] },
] };
type Interpretation = Extract<KnowledgeContent, { kind: 'statement' | 'relationship' }>;
type Request = { action: 'merge'; records: { recordId: string; revisionId: string }[]; content: Interpretation; rationale: string }
  | { action: 'undo'; recordId: string; revisionId: string; rationale: string };
const validate = new Ajv({ strict: true }).compile(consolidationSchema);
export function validateConsolidation(request: unknown): asserts request is Request {
  if (!validate(request)) throw new CommandError('invalid_input', 'Invalid consolidation request.');
}
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const conflict = (message: string): never => { throw new CommandError('conflict', message); };
function revision(record: KnowledgeRevision, status: 'current' | 'superseded'): KnowledgeChange {
  if (record.content.kind !== 'statement' && record.content.kind !== 'relationship') return invalid('Only statement and relationship interpretations can be consolidated.');
  return { recordId: record.recordId, revisionId: randomUUID(), baseRevisionId: record.revisionId, content: record.content,
    links: record.links, status, ...(record.validFrom ? { validFrom: record.validFrom } : {}),
    ...(status === 'superseded' ? { validUntil: new Date(Math.max(Date.now(), record.validFrom ? Date.parse(record.validFrom) : 0)).toISOString() }
      : record.validUntil ? { validUntil: record.validUntil } : {}) };
}
const ordered = (value: unknown): string => JSON.stringify(value, function (_key, item) {
  return item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item;
});
const normalizedRelation = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
function meaning(content: Interpretation) {
  if (content.kind === 'statement') { const { text: _text, ...value } = content; return value; }
  const { description: _description, relation, ...value } = content;
  return { ...value, relation: normalizedRelation(relation) };
}
function participants(record: KnowledgeRevision) {
  return record.links.filter(link => link.role === 'participant').map(link => ({ recordId: link.recordId, revisionId: link.revisionId ?? null }))
    .sort((first, second) => first.recordId.localeCompare(second.recordId) || String(first.revisionId).localeCompare(String(second.revisionId)));
}

/** Retire duplicate interpretations, never their evidence. Reversal checks every affected head. */
export function consolidateKnowledge(store: Pick<KnowledgeStore, 'inspect' | 'commit'>, id: string, request: unknown) {
  validateConsolidation(request);
  const current = (ref: { recordId: string; revisionId: string }) => {
    const record = store.inspect(ref.recordId);
    if (!record || record.revisionId !== ref.revisionId) return conflict('Consolidation evidence changed. Inspect the current interpretations.');
    if (!['statement', 'relationship'].includes(record.content.kind)) return invalid('Only statement and relationship interpretations can be consolidated.');
    return record;
  };
  if (request.action === 'undo') {
    const merged = current(request);
    if (merged.status === 'superseded') return conflict('This consolidation is no longer active.');
    const refs = merged.links.filter(link => link.role === 'supersedes');
    if (refs.length < 2 || refs.some(ref => !ref.revisionId)) return invalid('This interpretation does not identify a reversible consolidation.');
    const originals = refs.map(ref => current({ recordId: ref.recordId, revisionId: ref.revisionId! }));
    if (originals.some(record => record.status !== 'superseded')) return conflict('An original interpretation has already changed.');
    const restored = originals.map(record => {
      const before = record.baseRevisionId ? store.inspect(record.recordId, record.baseRevisionId) : undefined;
      if (!before || before.status === 'superseded') return conflict('The original interpretation is unavailable.');
      return { ...revision(before, 'current'), baseRevisionId: record.revisionId };
    });
    return store.commit({ id, causeId: id, changes: [...restored, revision(merged, 'superseded')] });
  }
  if (new Set(request.records.map(ref => ref.recordId)).size !== request.records.length) return invalid('Consolidation requires distinct interpretations.');
  const originals = request.records.map(current), ids = new Set(originals.map(record => record.recordId));
  const expected = meaning(request.content);
  for (const record of originals) {
    if (record.needsReview || record.status === 'superseded') return conflict('Review changed evidence before consolidation.');
    const originalMeaning = meaning(record.content as Interpretation);
    if (ordered(expected) !== ordered(originalMeaning) || record.validFrom !== originals[0]!.validFrom || record.validUntil !== originals[0]!.validUntil)
      return invalid('Keep different scopes, authority, uncertainty and validity separate. Revise understanding before combining it.');
    if (record.content.kind === 'relationship' && ordered(participants(record)) !== ordered(participants(originals[0]!)))
      return invalid('Keep relationships with different participants or participant revisions separate.');
    if (record.links.some(link => ids.has(link.recordId))) return invalid('Related interpretations with dependencies on one another need individual review.');
  }
  const retired = originals.map(record => revision(record, 'superseded'));
  const inherited = originals.flatMap(record => record.links.filter(link => link.role !== 'supersedes'));
  const links = [...new Map(inherited.map(link => [ordered(link), link])).values(),
    ...retired.map(record => ({ role: 'supersedes' as const, recordId: record.recordId, revisionId: record.revisionId }))];
  return store.commit({ id, causeId: id, changes: [...retired, {
    recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content: request.content, links,
    ...(originals[0]!.validFrom ? { validFrom: originals[0]!.validFrom! } : {}), ...(originals[0]!.validUntil ? { validUntil: originals[0]!.validUntil! } : {}),
  }] });
}
