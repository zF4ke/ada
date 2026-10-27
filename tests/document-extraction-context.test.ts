import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { codexContinuityKey } from '../apps/server/src/codex/continuity-key.ts';
import { knowledgeToolsForOffer } from '../apps/server/src/knowledge/tools.ts';
import type { DocumentTextExtraction } from '../apps/server/src/knowledge/document-pages.ts';
import type { TaskClaim } from '../packages/protocol/src/work.ts';
import { readContextJson } from '../apps/server/src/context-storage.ts';

async function fixture(run: (store: ConversationStore, db: Database.Database) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada extraction context ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  try { run(store, db); } finally {
    db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada extraction context '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function asset(store: ConversationStore) {
  const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'Original PDF response.' } });
  store.knowledge.registerAsset({ hash: 'a'.repeat(64), bytes: 100, path: 'fixture.pdf' });
  return store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'asset', name: 'Fixture PDF', mediaType: 'application/pdf', hash: 'a'.repeat(64), bytes: 100, purpose: 'Original evidence.' },
    links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }] }] })[0]!;
}
function start(store: ConversationStore, documentId: string) {
  const taskId = randomUUID(); store.work.apply({ commandId: randomUUID(), kind: 'start', taskId, goal: 'Read this original PDF.', model: 'fixture' });
  const claim = store.work.claim()!; assert.equal(claim.taskId, taskId);
  const offer = store.context.offer(taskId, claim.revision, { text: '', directIds: [documentId] });
  const activation = store.context.accept(taskId, { offerId: offer.id,
    selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Original document.' })), exclusions: [],
    reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Original fixture evidence.' })), gaps: [] });
  return { claim, activation };
}
function admit(store: ConversationStore, claim: TaskClaim, activationId: string, recordId: string, revisionId: string, firstPage = 1, count = 2, adapter = 'extract_document') {
  const attemptId = randomUUID();
  store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter, request: { recordId, revisionId, firstPage, count }, resources: [], activationId }, attemptId);
  return attemptId;
}
const parsed = (first = 1, count = 2): DocumentTextExtraction => ({ parser: 'fixture-parser/1', totalPages: 3,
  pages: Array.from({ length: count }, (_, index) => ({ page: first + index, text: `Mechanical text on page ${first + index}.` })) });
const cacheKey = (store: ConversationStore, taskId: string) => codexContinuityKey({ model: 'fixture', effort: 'low', tools: knowledgeToolsForOffer(undefined),
  messages: [{ role: 'user', content: 'Read this original PDF.' }, { role: 'user', content: JSON.stringify({ knowledge: { activation: store.context.current(taskId) } }) }] });
const pending = (db: Database.Database, taskId: string) => (db.prepare("SELECT count(*) AS n FROM knowledge_delivery WHERE task_id=? AND state='pending'").get(taskId) as { n: number }).n;

test('admitted mechanical pages preserve the acting activation and native key without selecting inferred text or consuming peer reviews', async () => fixture((store, db) => {
  const document = asset(store), own = start(store, document.recordId), peer = start(store, document.recordId);
  const attempt = admit(store, own.claim, own.activation.id, document.recordId, document.revisionId), before = cacheKey(store, own.claim.taskId);
  const pages = store.context.retainDocumentExtraction(own.claim, attempt, parsed());
  assert.equal(pages.length, 2); assert.doesNotThrow(() => store.context.assert(own.claim.taskId, own.activation.id));
  assert.equal(store.context.currentReference(own.claim.taskId)!.id, own.activation.id); assert.equal(cacheKey(store, own.claim.taskId), before);
  assert.deepEqual(store.context.current(own.claim.taskId)!.decision, own.activation.decision);
  for (const page of pages) {
    const retained = store.knowledge.inspect(page.recordId, page.revisionId)!;
    assert.equal(retained.origin, 'inference'); assert.equal(retained.content.kind, 'statement');
    assert.ok(retained.content.kind === 'statement' && retained.content.mode === 'inference' && retained.content.uncertainty === 'tentative' && retained.content.scope.basis === 'inferred');
    assert.deepEqual(retained.links, [{ role: 'derived_from', recordId: document.recordId, revisionId: document.revisionId }]);
    assert.ok(!own.activation.decision.selections.some(item => item.recordId === page.recordId));
  }
  assert.equal(pending(db, own.claim.taskId), 0);
  assert.throws(() => store.context.assert(peer.claim.taskId, peer.activation.id), /review/);
  const repeated = store.context.retainDocumentExtraction(own.claim, attempt, parsed());
  assert.deepEqual(repeated, pages); assert.doesNotThrow(() => store.context.assert(own.claim.taskId, own.activation.id));
  store.work.observe({ id: randomUUID(), attemptId: attempt, outcome: 'succeeded', released: true, result: { pages } });
  const next = admit(store, own.claim, own.activation.id, document.recordId, document.revisionId, 2, 2);
  const overlapping = store.context.retainDocumentExtraction(own.claim, next, parsed(2, 2));
  assert.deepEqual(overlapping[0], pages[1]); assert.equal(store.knowledge.browse(0, 40, '', 'statement').records.length, 3);
  assert.equal(cacheKey(store, own.claim.taskId), before);
  store.context.expose(own.claim, { pages });
  const storedOffer = db.prepare('SELECT value FROM knowledge_offer WHERE offer_id=?').get(own.activation.decision.offerId) as { value: string };
  assert.deepEqual(JSON.parse(readContextJson(db, storedOffer.value)).inspectionExposure.records, pages);
  const page = store.knowledge.inspect(pages[0]!.recordId)!;
  store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: page.recordId, revisionId: randomUUID(), baseRevisionId: page.revisionId,
    content: { ...page.content, kind: 'statement', mode: 'inference', text: 'An ordinary interpretation remains a review trigger.', uncertainty: 'tentative',
      scope: { mode: 'contextual', basis: 'inferred', description: 'Fixture', entities: [document.recordId] } }, links: page.links }] });
  assert.throws(() => store.context.assert(own.claim.taskId, own.activation.id), /review/);
}));

for (const search of [false, true]) for (const control of ['owner', 'stop', 'erase'] as const) test(`document retention refuses ${control} changes without swallowing their control or retaining pages${search ? ' for global find' : ''}`, async () => fixture((store, db) => {
  const document = asset(store), own = start(store, document.recordId);
  const attempt = search ? admitFind(store, own.claim, own.activation.id, document.recordId, document.revisionId, ['Mechanical'])
    : admit(store, own.claim, own.activation.id, document.recordId, document.revisionId);
  if (control === 'owner') store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Change the requested investigation.' } });
  else if (control === 'stop') store.work.apply({ commandId: randomUUID(), kind: 'stop', taskId: own.claim.taskId, revision: own.claim.revision });
  else db.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(), document.revisionId);
  const before = pending(db, own.claim.taskId);
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, attempt, search ? parsed(1, 3) : parsed()));
  assert.equal(store.knowledge.browse(0, 40, '', 'statement').records.length, 0);
  assert.equal(pending(db, own.claim.taskId), before);
}));

function admitFind(store: ConversationStore, claim: TaskClaim, activationId: string, recordId: string, revisionId: string, queries: string[], range = {}) {
  const attemptId = randomUUID();
  store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'find_document',
    request: { recordId, revisionId, queries, ...range }, resources: [], activationId }, attemptId);
  return attemptId;
}

test('global find retains only matching pages with ordinary identities, stable native context and peer review delivery', async () => fixture((store, db) => {
  const document = asset(store), own = start(store, document.recordId), peer = start(store, document.recordId);
  const attempt = admitFind(store, own.claim, own.activation.id, document.recordId, document.revisionId, ['appendix', 'not present']);
  const extracted = { ...parsed(1, 38), totalPages: 38 }; extracted.pages[23]!.text = 'Appendix evidence beyond the preview window.';
  const before = cacheKey(store, own.claim.taskId), pages = store.context.retainDocumentExtraction(own.claim, attempt, extracted);
  assert.equal(pages.length, 1); assert.equal(store.knowledge.browse(0, 100, '', 'statement').records.length, 1);
  assert.deepEqual(store.context.retainDocumentExtraction(own.claim, attempt, extracted), pages);
  assert.equal(cacheKey(store, own.claim.taskId), before); assert.deepEqual(store.context.current(own.claim.taskId)!.decision, own.activation.decision);
  assert.doesNotThrow(() => store.context.assert(own.claim.taskId, own.activation.id)); assert.equal(pending(db, own.claim.taskId), 0);
  assert.throws(() => store.context.assert(peer.claim.taskId, peer.activation.id), /review/);
  assert.ok(store.knowledge.inspect(document.recordId, document.revisionId));
  const match = store.knowledge.inspect(pages[0]!.recordId, pages[0]!.revisionId)!;
  assert.equal(match.origin, 'inference'); assert.deepEqual(match.links, [{ role: 'derived_from', recordId: document.recordId, revisionId: document.revisionId }]);
  assert.ok(!own.activation.decision.selections.some(selection => selection.recordId === match.recordId));
  store.work.observe({ id: randomUUID(), attemptId: attempt, outcome: 'succeeded', released: true, result: { pages } });
  const extraction = admit(store, own.claim, own.activation.id, document.recordId, document.revisionId, 24, 1);
  assert.deepEqual(store.context.retainDocumentExtraction(own.claim, extraction, { ...extracted, pages: [extracted.pages[23]!] }), pages);
  assert.equal(store.knowledge.browse(0, 100, '', 'statement').records.length, 1);
  db.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(), document.revisionId);
  assert.equal(store.knowledge.inspect(match.recordId, match.revisionId), undefined);
}));

test('find retention validates all scanned pages before filtering, caps admission at 200, and truthfully retains zero misses', async () => fixture((store, db) => {
  const document = asset(store), own = start(store, document.recordId), before = cacheKey(store, own.claim.taskId);
  const attempt = admitFind(store, own.claim, own.activation.id, document.recordId, document.revisionId, ['absent']);
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, attempt, { ...parsed(), totalPages: 38 }), /admitted PDF range/);
  const reordered = { ...parsed(1, 38), totalPages: 38 }; reordered.pages[30]!.page = 30;
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, attempt, reordered), /admitted PDF range/);
  assert.deepEqual(store.context.retainDocumentExtraction(own.claim, attempt, { ...parsed(1, 38), totalPages: 38 }), []);
  assert.equal(store.knowledge.browse(0, 100, '', 'statement').records.length, 0); assert.equal(pending(db, own.claim.taskId), 0);
  assert.equal(cacheKey(store, own.claim.taskId), before); assert.ok(store.knowledge.inspect(document.recordId, document.revisionId));
  store.work.observe({ id: randomUUID(), attemptId: attempt, outcome: 'succeeded', released: true, result: { pages: [] } });
  const tooMany = admitFind(store, own.claim, own.activation.id, document.recordId, document.revisionId, ['Mechanical'], { maxPages: 201 });
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, tooMany, { ...parsed(1, 201), totalPages: 201 }), /admitted PDF range/);
  assert.equal(store.knowledge.browse(0, 100, '', 'statement').records.length, 0);
}));

test('document retention checks the admitted tool and page range, and erasing an original withholds retained pages', async () => fixture((store, db) => {
  const document = asset(store), own = start(store, document.recordId);
  const wrong = admit(store, own.claim, own.activation.id, document.recordId, document.revisionId, 1, 2, 'read_file');
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, wrong, parsed()), /document extraction/);
  const attempt = admit(store, own.claim, own.activation.id, document.recordId, document.revisionId);
  assert.throws(() => store.context.retainDocumentExtraction(own.claim, attempt, parsed(2, 2)), /admitted PDF range/);
  const pages = store.context.retainDocumentExtraction(own.claim, attempt, parsed());
  db.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(), document.revisionId);
  for (const page of pages) assert.equal(store.knowledge.inspect(page.recordId, page.revisionId), undefined);
}));
