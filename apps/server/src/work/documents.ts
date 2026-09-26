import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import type { ToolExecution } from './tools.ts';

type Extraction = { pages: { page: number; text: string }[]; totalPages: number; parser: string; error?: string; image?: Uint8Array; page?: number };
function identity(parts: unknown[]) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
async function parse(bytes: Buffer, firstPage: number, count: number, signal: AbortSignal, render = false): Promise<Extraction> {
  signal.throwIfAborted();
  const worker = new Worker(join(__dirname, 'document-worker.mjs'), { workerData: { bytes, firstPage, count, render },
    resourceLimits: { maxOldGenerationSizeMb: 256 } });
  let abort: () => void = () => {};
  try {
    return await new Promise<Extraction>((resolve, reject) => {
      abort = () => reject(signal.reason); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) return abort();
      worker.once('message', (result: Extraction) => result.error ? reject(new Error(result.error)) : resolve(result));
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('Document parser exited before returning a result.')));
    });
  } finally { signal.removeEventListener('abort', abort); await worker.terminate(); }
}

export async function extractDocument(persistence: Persistence, directory: string,
  args: { recordId: string; revisionId: string; firstPage: number; count: number }, signal: AbortSignal,
  authorize: () => Promise<boolean>, render = false): Promise<ToolExecution> {
  const record = await persistence.knowledge('inspect', args.recordId, args.revisionId);
  if (record?.content.kind !== 'asset' || record.content.mediaType !== 'application/pdf') throw new Error('Choose an available retained PDF asset revision.');
  if (record.content.bytes > 100_000_000) throw new Error('Split PDFs larger than 100 MB into smaller documents before extraction.');
  if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before extraction.' } };
  const bytes = await new KnowledgeAssets(directory, persistence).read(record.content.hash, record.content.bytes);
  const extracted = await parse(bytes, args.firstPage, args.count, signal, render);
  if (render) {
    signal.throwIfAborted();
    const asset = await new KnowledgeAssets(directory, persistence).stage(Buffer.from(extracted.image!));
    signal.throwIfAborted();
    if (!await authorize() || !await persistence.knowledge('inspect', record.recordId, record.revisionId)) throw new Error('Stopped or document evidence is unavailable.');
    const key = [record.recordId, record.revisionId, extracted.parser, 'render-v1', args.firstPage], commandId = identity(['document-command', ...key]);
    const [image] = await persistence.knowledge('commit', { id: commandId, causeId: commandId, changes: [{
      recordId: identity(['document-record', ...key]), revisionId: identity(['document-revision', ...key]), baseRevisionId: null,
      content: { kind: 'asset', name: `${record.content.name}, page ${args.firstPage}`, mediaType: 'image/png', ...asset,
        purpose: `Rendered PDF page ${args.firstPage} of ${extracted.totalPages}. Not yet visually inspected.` },
      links: [{ recordId: record.recordId, revisionId: record.revisionId, role: 'derived_from' }],
    }] });
    return { outcome: 'succeeded', released: true, value: { recordId: image!.recordId, revisionId: image!.revisionId,
      page: args.firstPage, totalPages: extracted.totalPages, ...asset, next: 'Use inspect_image with an enabled vision model to read or inspect this page.' } };
  }
  const pages = [];
  for (const page of extracted.pages) {
    signal.throwIfAborted();
    if (!await authorize()) throw new Error('Stopped before retaining extracted text.');
    if (!await persistence.knowledge('inspect', record.recordId, record.revisionId)) throw new Error('The document evidence is no longer available.');
    const key = [record.recordId, record.revisionId, extracted.parser, 'text-v1', page.page], commandId = identity(['document-command', ...key]);
    const [interpretation] = await persistence.knowledge('commit', { id: commandId, causeId: commandId, changes: [{
      recordId: identity(['document-record', ...key]), revisionId: identity(['document-revision', ...key]), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', uncertainty: 'tentative',
        text: `PDF text extraction, page ${page.page} of ${extracted.totalPages}. Parser: ${extracted.parser}. Reading order and character decoding may be imperfect. No OCR or visual interpretation.\n\n${page.text || '[No text extracted. This page may be blank, scanned, or use unsupported text encoding.]'}`,
        scope: { mode: 'contextual', basis: 'inferred', description: `Extracted text from ${record.content.name}, page ${page.page}.`, entities: [record.recordId] } },
      links: [{ recordId: record.recordId, revisionId: record.revisionId, role: 'derived_from' }],
    }] });
    pages.push({ page: page.page, recordId: interpretation!.recordId, revisionId: interpretation!.revisionId, characters: page.text.length,
      coverage: page.text ? 'text-extracted' : 'needs-visual-review' });
  }
  const last = extracted.pages.at(-1)!.page;
  return { outcome: 'succeeded', released: true, value: { parser: extracted.parser, totalPages: extracted.totalPages, pages,
    nextPage: last < extracted.totalPages ? last + 1 : null, visualCoverage: 'not-assessed' } };
}
