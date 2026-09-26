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
    const second = await extract({ ...args, firstPage: 2 }); assert.equal(second.nextPage, null);
    assert.equal(second.pages[0]!.coverage, 'needs-visual-review');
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
