import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { prepareKnowledgeRevision } from '../apps/server/src/knowledge/content.ts';
import { ConversationStore } from '../apps/server/src/store.ts';

const source = { recordId: randomUUID(), revisionId: randomUUID() };
const scope = { mode: 'contextual', basis: 'explicit', description: 'This conversation only.', entities: [] };
const statement = () => ({ content: { kind: 'statement', mode: 'assertion', text: 'A contextual observation.', uncertainty: 'asserted', scope },
  links: [{ role: 'derived_from', ...source }] });

test('model proposal preflight explains the missing exact owner span for explicit scope and instructions', () => {
  const missing = statement();
  assert.throws(() => prepareKnowledgeRevision({ changes: [missing] }), /derived_from.*owner.*span.*basis.*inferred/i);
  const instruction = { ...missing, content: { ...missing.content, mode: 'instruction', scope: { ...scope, basis: 'inferred' } } };
  assert.throws(() => prepareKnowledgeRevision({ changes: [instruction] }), /instruction.*owner.*span/i);
  const relationship = { content: { kind: 'relationship', relation: 'related', description: 'Two contextual notes.', state: 'proposed', scope },
    links: [...missing.links, { role: 'participant', ...source }, { role: 'participant', recordId: randomUUID(), revisionId: randomUUID() }] };
  assert.throws(() => prepareKnowledgeRevision({ changes: [relationship] }), /derived_from.*owner.*span/i);
  assert.equal(prepareKnowledgeRevision({ changes: [{ ...missing, content: { ...missing.content, scope: { ...scope, basis: 'inferred' } } }] }).changes.length, 1);
});

test('model proposal preflight catches impossible UTF-16 spans without guessing corrected offsets', () => {
  const missing = statement();
  assert.throws(() => prepareKnowledgeRevision({ changes: [{ ...missing, links: [{ ...missing.links[0], span: { start: 4, end: 7, quote: '😀' } }] }] }), /UTF-16|end.*start.*quote/i);
  assert.equal(prepareKnowledgeRevision({ changes: [{ ...missing, links: [{ ...missing.links[0], span: { start: 4, end: 6, quote: '😀' } }] }] }).changes.length, 1);
});

test('repaired proposals still require real owner provenance and exact retained text at commit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada knowledge proposal evidence '));
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const text = 'Apply this only to the current conversation.';
    const capture = (origin: 'owner' | 'import') => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin, text } });
    const owner = capture('owner'), imported = capture('import');
    const proposal = (record: typeof owner, quote = text) => prepareKnowledgeRevision({ changes: [{ ...statement(), links: [
      { role: 'derived_from', recordId: record.recordId, revisionId: record.revisionId, span: { start: 0, end: quote.length, quote } },
    ] }] }).changes;
    const commit = (changes: ReturnType<typeof proposal>) => store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes });
    assert.throws(() => commit(proposal(imported)), /Owner authority/);
    assert.throws(() => commit(proposal(owner, text.replace('current', 'another'))), /original span/);
    assert.equal(commit(proposal(owner)).length, 1);
    assert.equal((store.knowledge.inspect(owner.recordId)!.content as { text: string }).text, text);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada knowledge proposal evidence '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
