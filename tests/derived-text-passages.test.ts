import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { boundedModelToolResult } from '../apps/server/src/knowledge/model-preview.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

async function fixture(run: (store: ConversationStore, path: string) => void) {
  const dir = await mkdtemp(join(tmpdir(), 'Ada derived passages ')), path = join(dir, 'ada.sqlite');
  const store = new ConversationStore(path);
  try { run(store, path); } finally {
    store.close();
    assert.equal(dirname(resolve(dir)), resolve(tmpdir())); assert.ok(basename(dir).startsWith('Ada derived passages '));
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function derive(store: ConversationStore, source: KnowledgeRevision, text: string, previous?: KnowledgeRevision) {
  return store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{
    recordId: previous?.recordId ?? randomUUID(), revisionId: randomUUID(), baseRevisionId: previous?.revisionId ?? null,
    content: { kind: 'statement', mode: 'inference', text, uncertainty: 'tentative',
      scope: { mode: 'contextual', basis: 'inferred', description: 'Parser output for this document only.', entities: [source.recordId] } },
    links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }],
  }] })[0]!;
}
function capture(store: ConversationStore) {
  return store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Synthetic document bytes.' } });
}

test('large derived text can be read completely without losing its authority or parser qualifications', async () => {
  await fixture(store => {
    const source = capture(store), warning = 'Parser output is tentative. Columns, tables and reading order may be wrong.\n';
    const text = warning + 'Sample document text. 🧠 café\n'.repeat(6000), record = derive(store, source, text);
    let start = 0, recovered = '', reads = 0;
    do {
      const result = store.knowledge.inspectPassage(record.recordId, record.revisionId, start)!;
      assert.ok('passages' in result); assert.ok('textContext' in result); assert.ok(result.textContext);
      assert.equal(result.kind, 'statement'); assert.equal(result.origin, record.origin);
      assert.equal(result.content.kind, 'statement'); assert.equal(result.content.text, '');
      assert.deepEqual(result.content, { ...record.content, text: '' }); assert.deepEqual(result.links, record.links);
      assert.equal('sourceTextOmitted' in result, false); assert.equal(result.textHash, createHash('sha256').update(text).digest('hex'));
      assert.ok(result.textContext.text.startsWith(warning)); assert.ok(result.textContext.text.length <= 512);
      assert.match(result.qualification!, /derived record/);
      const passage = result.passages[0]!;
      assert.equal(passage.start, start); assert.equal(passage.end, start + passage.text.length);
      assert.equal(passage.offsetUnit, 'utf16'); assert.equal(passage.totalLength, text.length);
      assert.equal(passage.recordId, record.recordId); assert.equal(passage.revisionId, record.revisionId);
      assert.ok(passage.text.length <= 12000); recovered += passage.text; reads++;
      if (result.nextOffset === null) break;
      assert.ok(result.nextOffset > start); start = result.nextOffset;
    } while (true);
    assert.ok(reads > 10); assert.equal(recovered, text);
    assert.throws(() => store.knowledge.inspectPassage(record.recordId, record.revisionId, 0, 64001), /offsets/);
    const retained = store.knowledge.inspect(record.recordId)!;
    assert.equal(retained.content.kind, 'statement');
    assert.ok('text' in retained.content); assert.equal(retained.content.text, text, 'Inspection must not alter retained text.');
    const group = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'group', name: 'Fixture group', purpose: 'Nontext inspection.', abilityEvidence: 'unassessed' },
      links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }, { role: 'member', recordId: record.recordId }] }] })[0]!;
    assert.deepEqual(store.knowledge.inspectPassage(group.recordId, group.revisionId, 5, 8), store.knowledge.inspect(group.recordId, group.revisionId));
    const sourcePassage = store.knowledge.inspectPassage(source.recordId)!;
    assert.ok('sourceTextOmitted' in sourcePassage); assert.equal(sourcePassage.sourceTextOmitted, true);
    assert.equal('textContext' in sourcePassage, false); assert.equal('textHash' in sourcePassage, false);
  });
});

test('derived passage boundaries use exact UTF-16 offsets and revision-specific hashes', async () => {
  await fixture(store => {
    const source = capture(store), text = 'a'.repeat(511) + '🧠' + 'b'.repeat(11486) + '🌍' + 'tail';
    const record = derive(store, source, text), first = store.knowledge.inspectPassage(record.recordId)!;
    assert.ok('passages' in first && 'textContext' in first); assert.ok(first.textContext);
    assert.equal(first.textContext.end, 511); assert.equal(first.textContext.text, text.slice(0, 511));
    assert.equal(first.passages[0]!.end, 11999); assert.equal(first.nextOffset, 11999);
    const rest = store.knowledge.inspectPassage(record.recordId, record.revisionId, first.nextOffset!)!;
    assert.ok('passages' in rest); assert.equal(rest.passages[0]!.text, '🌍tail'); assert.equal(rest.nextOffset, null);
    for (const [start, end] of [[512, 514], [511, 512], [0, 12000], [-1, 5], [0.5, 4], [text.length + 1, undefined]]) {
      assert.throws(() => store.knowledge.inspectPassage(record.recordId, record.revisionId, start, end), /Invalid record passage offsets/);
    }
    const revised = derive(store, source, text + ' new edition', record);
    const historical = store.knowledge.inspectPassage(record.recordId, record.revisionId, 511, 513)!;
    const current = store.knowledge.inspectPassage(record.recordId, undefined, 511, 513)!;
    assert.ok('textHash' in historical && 'textHash' in current && 'passages' in historical);
    assert.equal(historical.revisionId, record.revisionId); assert.equal(current.revisionId, revised.revisionId);
    assert.notEqual(historical.textHash, current.textHash); assert.equal(historical.passages[0]!.text, '🧠');
    assert.equal(store.knowledge.inspectPassage(record.recordId, randomUUID()), undefined);
  });
});

test('source and derived reads clamp an oversized end to EOF while rejecting invalid starts, ranges and numeric offsets', async () => {
  await fixture(store => {
    const text = 'A complete short source 🧠.';
    const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text } });
    const derived = derive(store, source, text);
    for (const record of [source, derived]) {
      const result = store.knowledge.inspectPassage(record.recordId, record.revisionId, 0, 64000)!;
      assert.ok('passages' in result); assert.equal(result.passages[0]!.text, text);
      assert.equal(result.passages[0]!.start, 0); assert.equal(result.passages[0]!.end, text.length);
      assert.equal(result.passages[0]!.complete, true); assert.equal(result.nextOffset, null);
      const tail = store.knowledge.inspectPassage(record.recordId, record.revisionId, 2, Number.MAX_SAFE_INTEGER)!;
      assert.ok('passages' in tail); assert.equal(tail.passages[0]!.text, text.slice(2)); assert.equal(tail.nextOffset, null);
      for (const [start, end] of [[text.length + 1, 64000], [-1, 64000], [5, 3], [0, Infinity], [0, 100000.5], [NaN, 64000]]) {
        assert.throws(() => store.knowledge.inspectPassage(record.recordId, record.revisionId, start, end), /offsets/);
      }
    }
  });
});

test('model preview continuation reconstructs derived text at its displayed offset', async () => {
  await fixture(store => {
    const text = 'Tentative parser output.\n' + 'α🧠β'.repeat(6000), record = derive(store, capture(store), text);
    const inspected = store.knowledge.inspectPassage(record.recordId)!;
    const preview = boundedModelToolResult('inspect_knowledge', inspected, 5000) as typeof inspected;
    assert.ok(preview && 'passages' in preview && 'textHash' in preview);
    const passage = preview.passages[0]!;
    assert.ok(passage.end < 12000); assert.equal(preview.nextOffset, passage.end);
    assert.equal(passage.text, text.slice(0, passage.end));
    const next = store.knowledge.inspectPassage(record.recordId, record.revisionId, preview.nextOffset!)!;
    assert.ok('passages' in next && 'textHash' in next);
    assert.equal(passage.text + next.passages[0]!.text, text.slice(0, next.passages[0]!.end));
    assert.equal(preview.textHash, next.textHash); assert.equal(preview.kind, 'statement');
    assert.deepEqual(preview.content, inspected.content);
  });
});

test('default small derived inspections preserve complete instruction content and bounded previews remain pageable', async () => {
  await fixture(store => {
    const text = 'Use this exact writing guidance. ' + 'Keep the documented exceptions. '.repeat(200);
    const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
    const record = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'instruction', text, uncertainty: 'asserted', scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } },
      links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId, span: { start: 0, end: text.length, quote: text } }] }] })[0]!;
    const small = store.knowledge.inspectPassage(record.recordId, record.revisionId)!;
    assert.deepEqual(small, store.knowledge.inspect(record.recordId, record.revisionId));
    const preview = boundedModelToolResult('inspect_knowledge', small, 2400) as Record<string, any>;
    assert.equal(preview.kind, 'statement'); assert.ok(preview.passages[0].text.length > 0);
    assert.ok(preview.nextOffset > 0 && preview.nextOffset < text.length);
    const next = store.knowledge.inspectPassage(record.recordId, record.revisionId, preview.nextOffset)!;
    assert.ok('passages' in next); assert.equal(next.passages[0]!.text, text.slice(preview.nextOffset));
    assert.equal(preview.passages[0].text + next.passages[0]!.text, text);
  });
});

test('derived passage inspection cannot expose deleted supporting evidence', async () => {
  await fixture((store, path) => {
    const source = capture(store), record = derive(store, source, 'Tentative extracted text. '.repeat(2000)), observer = new Database(path);
    try {
      assert.ok(store.knowledge.inspectPassage(record.recordId, record.revisionId, 12000));
      observer.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(), source.revisionId);
      assert.equal(store.knowledge.inspectPassage(record.recordId, record.revisionId, 12000), undefined);
      assert.equal(store.knowledge.inspectPassage(record.recordId, undefined, 0), undefined);
    } finally { observer.close(); }
  });
});
