import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import Ajv from 'ajv';
import { ConversationStore } from '../apps/server/src/store.ts';
import { retrievalPolicy } from '../apps/server/src/knowledge/search.ts';
import { sourcePassages } from '../apps/server/src/knowledge/passages.ts';
import { knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';
import { knowledgeToolsForOffer } from '../apps/server/src/knowledge/tools.ts';
import type { KnowledgeChange, KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada expanded retrieval ')), path = join(directory, 'ada.sqlite'), store = new ConversationStore(path), db = new Database(path);
  return { store, db, close: async () => { db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada expanded retrieval ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const capture = (store: ConversationStore, text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
const batch = (changes: KnowledgeChange[]) => ({ id: randomUUID(), causeId: randomUUID(), changes });

test('a discovered relationship or group bridges to other members with qualifications inside the related budget',async()=>{
 for(const kind of ['relationship','group'] as const){
  const f=await fixture();
  try{
   const first=capture(f.store,'Quartzneedle navigation evidence.'),other=capture(f.store,'Copper route observations.'),contrary=capture(f.store,'Weekend route closure.');
   const participant=interpretation(other,'Copper path is available.');
   const challenge=interpretation(contrary,'The path closes on weekends.');challenge.links.push({role:'challenges',recordId:participant.recordId,revisionId:participant.revisionId});
   f.store.knowledge.commit(batch([participant,challenge]));
   const bridge:KnowledgeChange={...interpretation(first,''),content:kind==='relationship'?{kind:'relationship',relation:'Route dependency',description:'The two route observations concern one journey.',state:'proposed',scope:{mode:'unknown',basis:'inferred',description:'This journey only.',entities:[]}}:{kind:'group',name:'Journey planning',purpose:'Find the route observations together.',abilityEvidence:'unassessed'},
    links:[{role:'derived_from',recordId:first.recordId,revisionId:first.revisionId},...([first,participant].map(record=>({role:kind==='relationship'?'participant' as const:'member' as const,recordId:record.recordId,revisionId:record.revisionId}))) ]};
   f.store.knowledge.commit(batch([bridge]));
   const query={text:'Quartzneedle',policy:{...retrievalPolicy,lexical:1,semantic:1,experiences:1,related:2}};
   const found=f.store.search.query(query),ids=found.candidates.map(item=>item.record.recordId);
   assert.ok(ids.includes(bridge.recordId));assert.ok(ids.includes(participant.recordId),'Cross the discovered bridge to the nonmatching participant.');
   assert.ok(ids.includes(challenge.recordId),'Qualifications of the newly found participant must survive the ordinary related limit.');
   assert.ok(found.candidates.find(item=>item.record.recordId===challenge.recordId)!.requiredBy.includes(participant.recordId));
   const bounded=f.store.search.query({...query,policy:{...query.policy,related:1}});
   assert.ok(!bounded.candidates.some(item=>item.record.recordId===participant.recordId),'Bridge traversal shares the existing related-record budget.');
   const evidence=f.store.search.query({...query,policy:{...query.policy,expansion:'evidence'}});
   assert.ok(!evidence.candidates.some(item=>item.record.recordId===bridge.recordId),'Evidence-only retrieval does not cross bridges.');
   assert.equal(f.store.knowledge.inspect(bridge.recordId)!.content.kind,kind);
  }finally{await f.close();}
 }
});

test('pending selection schemas constrain offered choices while execution schemas stay stable', async () => {
  const f = await fixture();
  try {
    capture(f.store, 'Retained source before the task.');
    const taskId = randomUUID(); f.store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), model: 'fixture', goal: 'Inspect retained evidence.' });
    const claim = f.store.work.claim()!, first = f.store.context.offer(taskId, claim.revision);
    const decision = { offerId: first.id, selections: [], exclusions: [], reviews: [], gaps: [] };
    const schema = knowledgeToolsForOffer(first).find(tool => tool.function.name === 'select_knowledge')!.function.parameters;
    const validate = new Ajv({ strict: false }).compile(schema);
    assert.ok(validate(decision));
    assert.equal(validate({ ...decision, offerId: randomUUID() }), false);
    assert.equal(validate({ ...decision, selections: [{ recordId: randomUUID(), revisionId: randomUUID(), purpose: 'Unoffered source.' }] }), false);
    assert.equal(validate({ ...decision, exclusions: [{ recordId: randomUUID(), reason: 'Unoffered source.' }] }), false);
    assert.throws(() => f.store.context.accept(taskId, { ...decision, offerId: randomUUID() }));
    assert.throws(() => f.store.context.accept(taskId, { ...decision, reviews: [{ sequence: first.candidates.memorySequence, disposition: 'irrelevant', reason: 'Invented record sequence.' }] }));
    capture(f.store, 'New correction after the initial offer.');
    const next = f.store.context.offer(taskId, claim.revision);
    assert.ok(next.changes.length > 0);
    assert.notDeepEqual(knowledgeToolsForOffer(next), knowledgeToolsForOffer(first));
    assert.deepEqual(knowledgeToolsForOffer(first), knowledgeToolsForOffer(first), 'Identical pending offers keep identical schemas.');
    assert.deepEqual(knowledgeToolsForOffer(undefined), knowledgeToolsForOffer(undefined), 'Execution definitions contain no offer identity.');
    assert.throws(() => f.store.context.accept(taskId, { ...decision, offerId: next.id }));
    assert.throws(() => f.store.context.accept(taskId, { ...decision, offerId: next.id, reviews: next.changes.map(change => ({ sequence: change.sequence + 1000, disposition: 'applicable', reason: 'An unoffered sequence.' })) }));
    assert.ok(f.store.context.accept(taskId, { ...decision, offerId: next.id, reviews: next.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Read the changed evidence.' })) }).ready);
  } finally { await f.close(); }
});
function interpretation(original: KnowledgeRevision, text: string): KnowledgeChange {
  return { recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', text, mode: 'inference', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
    links: [{ recordId: original.recordId, revisionId: original.revisionId, role: 'derived_from' }] };
}

test('repeated summaries do not fill a small pool before independent contrary evidence', async () => {
  const f = await fixture();
  try {
    const repeated = capture(f.store, 'Transit preference.'), rare = capture(f.store, 'The owner needs accessible transit on weekends.');
    f.store.knowledge.commit(batch(Array.from({ length: 60 }, (_, index) => interpretation(repeated, `Transit transit transit recommendation ${index}.`))));
    const result = f.store.search.query({ text: 'transit', policy: { ...retrievalPolicy, lexical: 2, related: 1 } });
    assert.ok(result.candidates.some(item => item.record.recordId === rare.recordId));
    assert.ok(result.candidates.some(item => item.lineage.some(source => source.recordId === repeated.recordId)));
  } finally { await f.close(); }
});

test('a large pool does not replay dozens of summaries from the same evidence lineage', async () => {
  const f = await fixture();
  try {
    const original = capture(f.store, 'Synthetic transit preference.'), exception = capture(f.store, 'Weekend transit must remain accessible.');
    f.store.knowledge.commit(batch(Array.from({ length: 60 }, (_, index) => interpretation(original, `Transit preference interpretation ${index}.`))));
    const found = f.store.search.query({ text: 'transit', policy: { ...retrievalPolicy, related: 1 } });
    assert.ok(found.candidates.some(item => item.record.recordId === exception.recordId));
    assert.ok(found.candidates.filter(item => item.lineage.some(ref => ref.recordId === original.recordId)).length <= 3,
      'Ordinary ranking keeps representative hits and their original, rather than filling unused slots with copied summaries.');
  } finally { await f.close(); }
});

test('lineage selection discloses omitted distinct facts and exact direct retrieval recovers them', async () => {
  const f = await fixture();
  try {
    const original = capture(f.store, 'Observation document with several independent facts.');
    const records = f.store.knowledge.commit(batch(Array.from({ length: 10 }, (_, index) => interpretation(original, `Observation distinct fact ${index}.`))));
    f.db.prepare('INSERT INTO embedding_generation VALUES(?,?,?)').run('fixture', 'fake', 2);
    f.store.search.storeVectors('fixture', f.store.search.embeddingInputs('fixture').map(item => ({ ...item, vector: [1, 0] })));
    const query = { text: 'Observation', embedding: { generation: 'fixture', vector: [1, 0] } };
    const found = f.store.search.query(query);
    assert.equal(found.coverage.embedded, 11);
    assert.equal(found.coverage.limited, true);
    assert.equal(found.coverage.lineageFiltered, 8);
    assert.equal(found.policy.maximumRepresentativesPerLineage, 2);
    const omitted = records.filter(record => !found.candidates.some(item => item.record.recordId === record.recordId));
    assert.ok(omitted.length > 0, 'Shared provenance does not make distinct facts interchangeable.');
    const recovered = f.store.search.query({ ...query, directIds: omitted.map(record => record.recordId) });
    assert.ok(omitted.every(record => recovered.guidance.some(item => item.record.revisionId === record.revisionId)));
    assert.equal(f.store.knowledge.inspect(omitted[0]!.recordId)?.content.kind, 'statement');
    const discovered = new Set<string>();
    let cursor = 0;
    const inspect = f.store.knowledge.inspect;
    f.store.knowledge.inspect = () => { throw new Error('Connection paging must not hydrate canonical bodies.'); };
    do {
      const page = f.store.knowledge.connections(original.recordId, original.revisionId, cursor, 3)!;
      assert.equal('content' in page.focus, false);
      page.nodes.forEach(node => discovered.add(node!.recordId));
      cursor = page.nextCursor ?? 0;
    } while (cursor);
    f.store.knowledge.inspect = inspect;
    assert.ok(omitted.every(record => discovered.has(record.recordId)));
  } finally { await f.close(); }
});

test('qualifications of a retrieved inference bypass a saturated ordinary relationship pool', async () => {
  const f = await fixture();
  try {
    const original = capture(f.store, 'The observed build was fast on this host.'), contrary = capture(f.store, 'On the laptop the same build exceeded the available memory.'), rule = interpretation(original, 'Build build build performance prediction.');
    const exception = interpretation(contrary, 'Laptop qualification.'); exception.links.push({ role: 'challenges', recordId: rule.recordId, revisionId: rule.revisionId });
    f.store.knowledge.commit(batch([rule, exception]));
    const result = f.store.search.query({ text: 'build', policy: { ...retrievalPolicy, lexical: 1, related: 1 } });
    const challenge = result.candidates.find(item => item.record.recordId === exception.recordId);
    assert.ok(challenge?.requiredBy.includes(rule.recordId));
    assert.ok(result.candidates.some(item => item.record.recordId === contrary.recordId));
  } finally { await f.close(); }
});

test('long source passages preserve exact offsets, surrounding exceptions, distant citations and Unicode', async () => {
  const f = await fixture();
  try {
    const padding = Array.from({ length: 90 }, (_, index) => `Background ${index}. ${'Ordinary text. '.repeat(35)}`).join('\n\n');
    const clause = 'For a verified Aurora report, choose SILVER.\n\nUnless its date is before 2027, then choose INDIGO.\n\n';
    const quote = 'A distant qualification 🧠 remains required.';
    const text = `${padding}\n\n${clause}${padding}\n\n${quote}\n\n${padding}`, source = capture(f.store, text), start = text.indexOf(quote);
    const passages = sourcePassages(source, 'Aurora verified report', [{ role: 'supports', recordId: source.recordId, revisionId: source.revisionId, span: { start, end: start + quote.length, quote } }]);
    assert.ok(passages.some(passage => passage.text.includes(clause)));
    assert.ok(passages.some(passage => passage.text.includes(quote)));
    assert.ok(passages.every(passage => passage.text === text.slice(passage.start, passage.end) && passage.text.isWellFormed() && !passage.complete));
    assert.ok(passages.reduce((bytes, passage) => bytes + passage.text.length, 0) < text.length / 4);
    const result = f.store.search.query({ text: 'Aurora verified report', directIds: [source.recordId] });
    const projected = knowledgeForModel(result) as typeof result;
    assert.equal(projected.guidance[0]!.record.content.kind === 'source' && projected.guidance[0]!.record.content.text, '');
    assert.equal(f.store.knowledge.inspect(source.recordId)?.content.kind === 'source' && (f.store.knowledge.inspect(source.recordId)!.content as { text: string }).text, text);
    const page = f.store.knowledge.inspectPassage(source.recordId, source.revisionId, start, start + quote.length)!;
    assert.ok('passages' in page && page.passages[0]!.text === quote);
    assert.throws(() => f.store.knowledge.inspectPassage(source.recordId, source.revisionId, start + quote.indexOf('🧠') + 1, start + quote.length), /offsets/);
    assert.throws(() => f.store.knowledge.inspectPassage(source.recordId, source.revisionId, 0, 64001), /offsets/);
  } finally { await f.close(); }
});

test('default source passage pages keep Unicode characters whole at the page boundary', async () => {
  const f = await fixture();
  try {
    const text = `${'a'.repeat(11999)}🧠tail`, source = capture(f.store, text);
    const first = f.store.knowledge.inspectPassage(source.recordId)!;
    assert.ok('passages' in first);
    assert.equal(first.nextOffset, 11999);
    assert.equal(first.passages[0]!.text, 'a'.repeat(11999));
    const second = f.store.knowledge.inspectPassage(source.recordId, undefined, first.nextOffset)!;
    assert.ok('passages' in second);
    assert.equal(second.passages[0]!.text, '🧠tail');
    assert.equal(second.nextOffset, null);
    assert.throws(() => f.store.knowledge.inspectPassage(source.recordId, undefined, 0, 12000), /offsets/);
  } finally { await f.close(); }
});

test('semantic segment positions assemble an exact passage when query vocabulary does not occur in the source', async () => {
  const f = await fixture();
  try {
    const text = `${'Unrelated text.\n\n'.repeat(1000)}Rare navigation exception.\n\n${'Another topic.\n\n'.repeat(1000)}`, record = capture(f.store, text), start = text.indexOf('Rare navigation');
    const passages = sourcePassages(record, 'paraphrased request', [], [{ start, end: start + 26 }]);
    assert.ok(passages.some(passage => passage.text.includes('Rare navigation exception.')));
    assert.ok(passages.every(passage => passage.text === text.slice(passage.start, passage.end)));
  } finally { await f.close(); }
});

test('activation keeps passages from a follow-up search whose words differ from the task goal', async () => {
  const f = await fixture();
  try {
    const text = `${'Catalog context.\n\n'.repeat(1200)}Hematite navigation must retain its exception.\n\n${'Background notes.\n\n'.repeat(1200)}`, record = capture(f.store, text), taskId = randomUUID();
    f.store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), model: 'fixture', goal: 'Inspect the required knowledge.' });
    const task = f.store.work.task(taskId)!, offer = f.store.context.offer(taskId, task.revision, { text: 'Hematite navigation', directIds: [record.recordId] });
    const activation = f.store.context.accept(taskId, { offerId: offer.id, selections: [{ recordId: record.recordId, revisionId: record.revisionId, purpose: 'Read the navigational exception.' }],
      exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Required original source.' })), gaps: [] });
    assert.ok(activation.passages?.some(passage => passage.text.includes('Hematite navigation')));
    assert.ok(activation.passages!.reduce((total, passage) => total + passage.text.length, 0) < text.length / 4);
  } finally { await f.close(); }
});

test('a long unbroken paragraph returns an exact bounded matching window rather than its entire body', async () => {
  const f = await fixture();
  try {
    const clause = 'Quartz route is allowed, except when the road is closed.';
    const text = `${'Background prose. '.repeat(2000)}${clause}${'More prose. '.repeat(2000)}`, record = capture(f.store, text);
    const passages = sourcePassages(record, 'Quartz route');
    assert.equal(passages.length, 1); assert.ok(passages[0]!.text.includes(clause));
    assert.ok(passages[0]!.text.length < 7000); assert.equal(passages[0]!.text, text.slice(passages[0]!.start, passages[0]!.end));
  } finally { await f.close(); }
});

test('connected search pages summaries and ability inspection separates outcomes, challenges and overlapping groups', async () => {
  const f = await fixture();
  try {
    const origin = capture(f.store, 'Source for reusable reading practice.'), outcome = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: {
      kind: 'source', origin: 'observation', external: { namespace: 'ada/task-outcome', id: randomUUID() }, text: JSON.stringify({ recordedStatus: 'failed', goal: 'The scan omitted an important exception.' }) } });
    const members = f.store.knowledge.commit(batch(Array.from({ length: 18 }, (_, index) => interpretation(origin, `Reading member ${index}.`))));
    const taskId = randomUUID(); f.store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), model: 'fixture', goal: 'Check the source document.' });
    const experience: KnowledgeChange = { ...interpretation(origin, ''), content: { kind: 'experience', taskId, summary: 'A recorded reading trial.', attempts: [], attribution: 'challenged' },
      links: [{ role: 'derived_from', recordId: outcome.recordId, revisionId: outcome.revisionId }, { role: 'outcome', recordId: outcome.recordId, revisionId: outcome.revisionId }, { role: 'choice', recordId: members[0]!.recordId, revisionId: members[0]!.revisionId }] };
    const observed = f.store.knowledge.commit(batch([experience]))[0]!;
    const group: KnowledgeChange = { ...interpretation(origin, ''), content: { kind: 'group', name: 'Reading practice', purpose: 'Candidate ability in document review.', abilityEvidence: 'observed' },
      links: [{ role: 'derived_from', recordId: origin.recordId, revisionId: origin.revisionId }, { role: 'supports', recordId: observed.recordId, revisionId: observed.revisionId }, ...members.map(member => ({ role: 'member' as const, recordId: member.recordId }))] };
    const overlapping = { ...group, recordId: randomUUID(), revisionId: randomUUID(), content: { ...group.content, name: 'Fact checking' } as KnowledgeChange['content'] };
    f.store.knowledge.commit(batch([group, overlapping]));
    const challenge = interpretation(origin, 'A failed trial challenges this candidate ability.'); challenge.links.push({ role: 'challenges', recordId: group.recordId, revisionId: group.revisionId });
    f.store.knowledge.commit(batch([challenge])); f.store.search.synchronize();
    const first = f.store.knowledge.graphSearch('reading', 0, '', 3), second = f.store.knowledge.graphSearch('reading', first.nextCursor!, '', 3);
    assert.equal(first.records.length, 3); assert.ok(first.nextCursor); assert.ok(second.records.every(record => !first.records.some(prior => prior.recordId === record.recordId)));
    assert.ok(first.records.every(record => !('content' in record)));
    const evidence = []; let after = 0;
    do { const page = f.store.knowledge.ability(group.recordId, after, 3)!; assert.ok(page.evidence.length <= 3); evidence.push(...page.evidence);
      assert.ok(page.overlappingGroups.some(record => record.recordId === overlapping.recordId)); after = page.nextCursor ?? 0;
    } while (after);
    const result = evidence.find(item => item.record.recordId === observed.recordId);
    assert.equal(result?.outcome?.status, 'failed'); assert.equal(result?.attribution, 'challenged');
    assert.ok(evidence.some(item => item.role === 'challenges' && item.record.recordId === challenge.recordId));
    f.db.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), outcome.recordId);
    assert.ok(!JSON.stringify(f.store.knowledge.ability(group.recordId) ?? null).includes('The scan omitted'));
    assert.equal(f.store.knowledge.ability(group.recordId), undefined, 'Deleting required experience evidence withholds its dependent ability');
  } finally { await f.close(); }
});
