import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

// Two pages, one with text and one blank. Real cross-reference offsets exercise the PDF parser.
function pdf() {
  const stream = 'BT /F1 12 Tf 20 100 Td (Private paper text) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> >>'];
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
    const args = { recordId: asset.recordId, revisionId: asset.revisionId, firstPage: 1, count: 2, ...(find ? { find } : {}) }, attemptId = randomUUID();
    await tools.prepare(taskId, 'extract_document', args);
    await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'extract_document', request: args, resources: [], activationId: activation.id }, attemptId);
    let checks = 0;
    const checked = new Proxy(persistence, { get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== 'knowledge') return typeof value === 'function' ? value.bind(target) : value;
      return (...values: Parameters<Persistence['knowledge']>) => mode === 'unavailable' && checks === 2 && values[0] === 'inspect' && values[1] === asset.recordId ? Promise.resolve(undefined) : Reflect.apply(value, target, values);
    } });
    const run = tools.extractDocument(checked, args, signal, async () => {
      checks++;
      if (checks === 2 && mode === 'stop') { await persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId, revision: claim.revision }); return false; }
      await persistence.work('markSent', claim, attemptId); return true;
    }, false, { claim, attemptId });
    if (mode === 'complete') {
      const result = await run, value = result.value as { pages: { page: number; recordId: string; revisionId: string; text: string; textOmitted?: string; coverage: string }[];
        nextPage: number | null; matches?: { found: boolean; page?: number; recordId?: string; revisionId?: string; text?: string; matchedAt?: number; matchEnd?: number; range?: { start: number; end: number } }[] };
      assert.equal(result.outcome, 'succeeded'); assert.equal(value.pages.length, 2); assert.equal(checks, 2); assert.equal(value.nextPage, null);
      if (find) {
        assert.ok(value.pages.every(page => page.text === '' && page.textOmitted));
        const match = value.matches![0]!; assert.equal(match.found, true); assert.equal(match.page, 1);
        assert.equal(match.recordId, value.pages[0]!.recordId); assert.equal(match.revisionId, value.pages[0]!.revisionId);
        const retained = (await persistence.knowledge('inspect', match.recordId!, match.revisionId!))!;
        assert.equal(retained.content.kind, 'statement');
        if (retained.content.kind !== 'statement') throw Error('Expected retained page text');
        assert.equal(retained.content.text.slice(match.range!.start, match.range!.end), match.text);
        assert.equal(retained.content.text.slice(match.matchedAt!, match.matchEnd!), 'Private');
        assert.equal(value.matches![1]!.found, false); assert.equal(value.pages[1]!.coverage, 'needs-visual-review');
      } else { assert.match(value.pages[0]!.text, /Private paper text/); assert.equal(value.matches, undefined); }
      assert.equal((await persistence.context('currentReference', taskId))!.id, activation.id);
      await persistence.context('assert', taskId, activation.id);
    } else await assert.rejects(run, mode === 'stop' ? /Stopped/ : /no longer available/);
    const records = await persistence.knowledge('browse', 0, 40);
    assert.equal(records.records.filter(record => record.content.kind === 'statement').length, mode === 'complete' ? 2 : 0);
  } finally { await tools.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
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
    for (const find of [[], Array(7).fill('phrase'), ['x'.repeat(201)]]) await assert.rejects(tools.prepare(taskId, 'extract_document', { ...args, find }), /does not match/);
    const focused = (await tools.extractDocument(persistence, { ...args, find: ['PRIVATE'] }, signal, async () => true)).value as {
      nextPage: number | null; pages: { recordId: string; revisionId: string; text: string; textOmitted: string }[];
      matches: { found: boolean }[]; findScope: { firstPage: number; lastPage: number }; excerptCharacters: number;
    };
    assert.equal(focused.nextPage, 2); assert.equal(focused.pages[0]!.recordId, first.pages[0]!.recordId);
    assert.equal(focused.pages[0]!.text, ''); assert.ok(focused.pages[0]!.textOmitted); assert.equal(focused.matches[0]!.found, true); assert.ok(focused.excerptCharacters <= 16000);
    const second = await extract({ ...args, firstPage: 2 }); assert.equal(second.nextPage, null);
    assert.equal(second.pages[0]!.coverage, 'needs-visual-review');
    const outside = (await tools.extractDocument(persistence, { ...args, firstPage: 2, find: ['PRIVATE'] }, signal, async () => true)).value as typeof focused;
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
