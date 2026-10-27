import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { requiresStandaloneOperation } from '../apps/server/src/work/operation-policy.ts';
import { registeredDeferredTools } from '../apps/server/src/work/tool-catalog.ts';

// Real cross-reference offsets and page streams exercise the PDF parser.
function pdf(texts = ['Private paper text', '']) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${texts.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${texts.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const text of texts) {
    const page = objects.length + 1, stream = text ? `BT /F1 12 Tf 20 100 Td (${text}) Tj ET` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let value = '%PDF-1.4\n'; const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(value)); value += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = Buffer.byteLength(value);
  value += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value);
}

for (const find of [undefined, ['PRIVATE', 'not in this range']]) for (const mode of ['complete', 'stop', 'unavailable'] as const) test(`multi-page PDF extraction commits atomically under real authorization: ${mode}${find ? ' with find' : ''}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada documents ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID(), files = tools.workspace(taskId), signal = new AbortController().signal;
  try {
    await files.initialize(); await writeFile(await files.path('paper.pdf'), pdf());
    const retained = await tools.importAsset(persistence, taskId, { path: 'paper.pdf', purpose: 'Synthetic document.' }, signal, async () => true);
    const asset = retained.value as { recordId: string; revisionId: string };
    await persistence.work('apply', { kind: 'start', taskId, commandId: randomUUID(), goal: 'Extract both PDF pages.', model: 'fixture' });
    const claim = (await persistence.work('claim'))!, offer = await persistence.context('offer', taskId, claim.revision);
    const activation = await persistence.context('accept', taskId, { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Original document evidence.' })), exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'irrelevant', reason: 'Initial fixture evidence.' })), gaps: [] });
    const args = { recordId: asset.recordId, revisionId: asset.revisionId, ...(find ? { queries: find, maxPages: 2 } : { firstPage: 1, count: 2 }) }, attemptId = randomUUID(), name = find ? 'find_document' : 'extract_document';
    await tools.prepare(taskId, name, args);
    await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: name, request: args, resources: [], activationId: activation.id }, attemptId);
    let checks = 0;
    const checked = new Proxy(persistence, { get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== 'knowledge') return typeof value === 'function' ? value.bind(target) : value;
      return (...values: Parameters<Persistence['knowledge']>) => mode === 'unavailable' && checks === 2 && values[0] === 'inspect' && values[1] === asset.recordId ? Promise.resolve(undefined) : Reflect.apply(value, target, values);
    } });
    const authorize = async () => {
      checks++;
      if (checks === 2 && mode === 'stop') { await persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId, revision: claim.revision }); return false; }
      await persistence.work('markSent', claim, attemptId); return true;
    };
    const run = find ? tools.findDocument(checked, args, signal, authorize, { claim, attemptId })
      : tools.extractDocument(checked, args, signal, authorize, false, { claim, attemptId });
    if (mode === 'complete') {
      const result = await run, value = result.value as { retainedPages: { recordId: string; revisionId: string }[]; pages: { page: number; recordId: string; revisionId: string; text: string; textOmitted?: string; coverage: string }[];
        nextPage: number | null; matches?: { found: boolean; page?: number; recordId?: string; revisionId?: string; text?: string; matchedAt?: number; matchEnd?: number; range?: { start: number; end: number } }[] };
      assert.equal(result.outcome, 'succeeded'); assert.equal(find ? value.retainedPages.length : value.pages.length, find ? 1 : 2); assert.equal(checks, 2); assert.equal(value.nextPage, null);
      if (find) {
        assert.equal(value.pages, undefined);
        const match = value.matches![0]!; assert.equal(match.found, true); assert.equal(match.page, 1);
        assert.equal(match.recordId, value.retainedPages[0]!.recordId); assert.equal(match.revisionId, value.retainedPages[0]!.revisionId);
        const retained = (await persistence.knowledge('inspect', match.recordId!, match.revisionId!))!;
        assert.equal(retained.content.kind, 'statement');
        if (retained.content.kind !== 'statement') throw Error('Expected retained page text');
        assert.equal(retained.content.text.slice(match.range!.start, match.range!.end), match.text);
        assert.equal(retained.content.text.slice(match.matchedAt!, match.matchEnd!), 'Private');
        assert.equal(value.matches![1]!.found, false);
      } else { assert.match(value.pages[0]!.text, /Private paper text/); assert.equal(value.matches, undefined); }
      assert.equal((await persistence.context('currentReference', taskId))!.id, activation.id);
      await persistence.context('assert', taskId, activation.id);
    } else await assert.rejects(run, mode === 'stop' ? /Stopped/ : /no longer available/);
    const records = await persistence.knowledge('browse', 0, 40);
    assert.equal(records.records.filter(record => record.content.kind === 'statement').length, mode === 'complete' ? (find ? 1 : 2) : 0);
  } finally { await tools.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('global PDF find reaches a late appendix in one default call, preserving original bytes and matching-only identities', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada document find ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID(), signal = new AbortController().signal;
  try {
    const files = tools.workspace(taskId); await files.initialize();
    const texts = Array.from({ length: 38 }, (_, index) => `Ordinary text for page ${index + 1}.`); texts[23] = 'Appendix allocation note.';
    const bytes = pdf(texts); await writeFile(await files.path('late.pdf'), bytes);
    const retained = (await tools.importAsset(persistence, taskId, { path: 'late.pdf', purpose: 'Synthetic late-page text.' }, signal, async () => true)).value as { recordId: string; revisionId: string };
    const asset = { recordId: retained.recordId, revisionId: retained.revisionId };
    const args = { ...asset, queries: ['APPENDIX', 'allocation', 'not present'] };
    await tools.prepare(taskId, 'find_document', args); assert.ok(registeredDeferredTools().includes('find_document')); assert.equal(requiresStandaloneOperation('find_document'), true);
    assert.deepEqual(await tools.prepare(taskId, 'find_document', args), [{ key: `knowledge/document/${encodeURIComponent(asset.recordId)}`, mode: 'read' }]);
    const find = async () => (await tools.findDocument(persistence, args, signal, async () => true)).value as {
      totalPages: number; searchedPages: { firstPage: number; lastPage: number; count: number }; complete: boolean; nextPage: number | null;
      retainedPages: { recordId: string; revisionId: string }[]; matches: { found: boolean; page?: number }[];
    };
    const result = await find(); assert.equal(result.totalPages, 38); assert.equal(result.complete, true); assert.equal(result.nextPage, null);
    assert.deepEqual(result.searchedPages, { firstPage: 1, lastPage: 38, count: 38 });
    assert.deepEqual(result.matches.map(match => match.found), [true, true, false]); assert.equal(result.matches[0]!.page, 24); assert.equal(result.retainedPages.length, 1);
    assert.deepEqual(await find(), result);
    assert.equal((await persistence.knowledge('browse', 0, 100, '', 'statement')).records.length, 1);
    const ordinary = (await tools.extractDocument(persistence, { ...asset, firstPage: 24, count: 1 }, signal, async () => true)).value as { pages: { recordId: string; revisionId: string }[] };
    assert.equal(ordinary.pages[0]!.recordId, result.retainedPages[0]!.recordId); assert.equal(ordinary.pages[0]!.revisionId, result.retainedPages[0]!.revisionId);
    const original = (await persistence.knowledge('inspect', asset.recordId, asset.revisionId))!;
    if (original.content.kind !== 'asset') throw Error('Expected original PDF asset');
    assert.deepEqual(await new KnowledgeAssets(directory, persistence).read(original.content.hash, original.content.bytes), bytes);
  } finally { await tools.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada document find ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('PDF find stops at 200 actual pages, continues without skipping, and retains no unmatched pages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada document find ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID(), signal = new AbortController().signal;
  try {
    const files = tools.workspace(taskId); await files.initialize();
    const texts = Array.from({ length: 201 }, () => 'Unrelated body.'); texts[200] = 'Final boundary token.';
    await writeFile(await files.path('long.pdf'), pdf(texts));
    const asset = (await tools.importAsset(persistence, taskId, { path: 'long.pdf', purpose: 'Synthetic scan cap.' }, signal, async () => true)).value as { recordId: string; revisionId: string };
    const args = { ...asset, queries: ['boundary'] };
    for (const maxPages of [0, 201]) {
      await assert.rejects(tools.prepare(taskId, 'find_document', { ...args, maxPages }), /does not match/);
      await assert.rejects(tools.findDocument(persistence, { ...args, maxPages }, signal, async () => true), /between 1 and 200/);
    }
    await assert.rejects(tools.extractDocument(persistence, { ...asset, firstPage: 1, count: 21 }, signal, async () => true), /between 1 and 20/);
    const first = (await tools.findDocument(persistence, args, signal, async () => true)).value as { searchedPages: { firstPage: number; lastPage: number; count: number }; complete: boolean; nextPage: number; matches: { found: boolean; page?: number }[]; retainedPages: unknown[] };
    assert.deepEqual(first.searchedPages, { firstPage: 1, lastPage: 200, count: 200 }); assert.equal(first.complete, false); assert.equal(first.nextPage, 201);
    assert.equal(first.matches[0]!.found, false); assert.deepEqual(first.retainedPages, []);
    assert.equal((await persistence.knowledge('browse', 0, 100, '', 'statement')).records.length, 0);
    const last = (await tools.findDocument(persistence, { ...args, firstPage: first.nextPage }, signal, async () => true)).value as typeof first;
    assert.deepEqual(last.searchedPages, { firstPage: 201, lastPage: 201, count: 1 }); assert.equal(last.complete, true); assert.equal(last.nextPage, null);
    assert.equal(last.matches[0]!.found, true); assert.equal(last.matches[0]!.page, 201); assert.equal(last.retainedPages.length, 1);
    assert.equal((await persistence.knowledge('browse', 0, 100, '', 'statement')).records.length, 1);
    await assert.rejects(tools.findDocument(persistence, { ...args, firstPage: 202 }, signal, async () => true), /outside this document/);
    assert.ok(await persistence.knowledge('inspect', asset.recordId, asset.revisionId));
  } finally { await tools.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada document find ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('PDF find parser failure and in-flight cancellation retain no partial matches', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada document find ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID();
  try {
    const files = tools.workspace(taskId); await files.initialize();
    for (const mode of ['invalid', 'cancel'] as const) {
      const bytes = mode === 'invalid' ? Buffer.from('%PDF-1.4\nnot a PDF') : pdf(Array(200).fill('Potential matching text.'));
      await writeFile(await files.path(`${mode}.pdf`), bytes);
      const asset = (await tools.importAsset(persistence, taskId, { path: `${mode}.pdf`, purpose: 'Synthetic parser failure.' }, new AbortController().signal, async () => true)).value as { recordId: string; revisionId: string };
      const abort = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await assert.rejects(tools.findDocument(persistence, { ...asset, queries: ['matching'] }, abort.signal, async () => {
          if (mode === 'cancel') timer = setTimeout(() => abort.abort(new Error('Synthetic parser cancellation')), 5);
          return true;
        }), mode === 'cancel' ? /Synthetic parser cancellation/ : /Invalid PDF|PDF|document/i);
      } finally { clearTimeout(timer); }
      assert.equal((await persistence.knowledge('browse', 0, 100, '', 'statement')).records.length, 0);
      assert.ok(await persistence.knowledge('inspect', asset.recordId, asset.revisionId));
    }
  } finally { await tools.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada document find ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('PDF extraction retains page-linked interpretations, flags visual gaps, deduplicates retries and follows source deletion', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada documents ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID(), files = tools.workspace(taskId), signal = new AbortController().signal;
  try {
    await files.initialize(); await writeFile(await files.path('paper.pdf'), pdf());
    const retained = await tools.importAsset(persistence, taskId, { path: 'paper.pdf', purpose: 'Test document' }, signal, async () => true);
    const asset = retained.value as { recordId: string; revisionId: string };
    const args = { recordId: asset.recordId, revisionId: asset.revisionId, firstPage: 1, count: 1 };
    await tools.prepare(taskId, 'extract_document', args);
    const extract = async (request = args) => (await tools.extractDocument(persistence, request, signal, async () => true)).value as {
      totalPages: number; nextPage: number | null; pages: { page: number; coverage: string; recordId: string; revisionId: string }[] };
    const first = await extract(); assert.equal(first.totalPages, 2); assert.equal(first.nextPage, 2);
    assert.equal(first.pages[0]!.coverage, 'text-extracted');
    const record = (await persistence.knowledge('inspect', first.pages[0]!.recordId))!;
    assert.ok(record.content.kind === 'statement' && record.content.text.includes('Private paper text'));
    assert.equal(record.links[0]!.recordId, asset.recordId);
    assert.deepEqual(await extract(), first);
    for (const queries of [[], Array(7).fill('phrase'), ['x'.repeat(201)]]) await assert.rejects(tools.prepare(taskId, 'find_document', { recordId: asset.recordId, revisionId: asset.revisionId, queries }), /does not match/);
    await assert.rejects(tools.prepare(taskId, 'extract_document', { ...args, find: ['PRIVATE'] }), /does not match/);
    const focused = (await tools.findDocument(persistence, { ...asset, maxPages: 1, queries: ['PRIVATE'] }, signal, async () => true)).value as {
      nextPage: number | null; retainedPages: { recordId: string; revisionId: string }[];
      matches: { found: boolean }[]; findScope: { firstPage: number; lastPage: number }; excerptCharacters: number;
    };
    assert.equal(focused.nextPage, 2); assert.equal(focused.retainedPages[0]!.recordId, first.pages[0]!.recordId);
    assert.equal(focused.matches[0]!.found, true); assert.ok(focused.excerptCharacters <= 16000);
    const second = await extract({ ...args, firstPage: 2 }); assert.equal(second.nextPage, null);
    assert.equal(second.pages[0]!.coverage, 'needs-visual-review');
    const outside = (await tools.findDocument(persistence, { ...asset, firstPage: 2, queries: ['PRIVATE'] }, signal, async () => true)).value as typeof focused;
    assert.equal(outside.matches[0]!.found, false); assert.deepEqual(outside.findScope.firstPage, 2); assert.equal(outside.findScope.lastPage, 2); assert.equal(outside.nextPage, null);
    await assert.rejects(extract({ ...args, firstPage: 3 }), /outside this document/);
    const stop = new AbortController(); stop.abort();
    await assert.rejects(tools.extractDocument(persistence, args, stop.signal, async () => true));
    const denied = await tools.extractDocument(persistence, args, signal, async () => false); assert.equal(denied.outcome, 'cancelled');
    const rendered = await tools.extractDocument(persistence, { ...args, firstPage: 2 }, signal, async () => true, true);
    const image = rendered.value as { recordId: string; revisionId: string; bytes: number };
    assert.ok(image.bytes > 0);
    const imageRecord = (await persistence.knowledge('inspect', image.recordId))!;
    assert.ok(imageRecord.content.kind === 'asset' && imageRecord.content.mediaType === 'image/png');
    assert.equal(imageRecord.links[0]!.recordId, asset.recordId);
    assert.deepEqual((await tools.extractDocument(persistence, { ...args, firstPage: 2 }, signal, async () => true, true)).value, image);
    const plan = await persistence.deletionPlan([asset.recordId]);
    assert.ok(plan.records.some(item => item.recordId === first.pages[0]!.recordId));
    assert.ok(plan.records.some(item => item.recordId === second.pages[0]!.recordId));
    assert.ok(plan.records.some(item => item.recordId === image.recordId));
  } finally {
    await tools.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada documents '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
