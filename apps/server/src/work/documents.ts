import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import type { ToolExecution } from './tools.ts';
import type { KnowledgeChange } from '../../../../packages/protocol/src/knowledge.ts';
import { documentIdentity as identity, documentPageChanges, findDocumentPageChanges, type DocumentTextExtraction } from '../knowledge/document-pages.ts';
import { documentFindRange, type DocumentFindRequest } from '../knowledge/document-find.ts';

export type DocumentExtractionRequest = { recordId: string; revisionId: string; firstPage: number; count: number };

type Extraction = { pages: { page: number; text: string }[]; totalPages: number; parser: string; error?: string; image?: Uint8Array; page?: number };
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

async function readDocument(persistence: Persistence, directory: string, args: DocumentExtractionRequest, signal: AbortSignal,
  authorize: () => Promise<boolean>, render = false) {
  signal.throwIfAborted();
  const record = await persistence.knowledge('inspect', args.recordId, args.revisionId);
  if (record?.content.kind !== 'asset' || record.content.mediaType !== 'application/pdf') throw new Error('Choose an available retained PDF asset revision.');
  if (record.content.bytes > 100_000_000) throw new Error('Split PDFs larger than 100 MB into smaller documents before extraction.');
  if (!await authorize()) return;
  const bytes = await new KnowledgeAssets(directory, persistence).read(record.content.hash, record.content.bytes);
  const extracted = await parse(bytes, args.firstPage, args.count, signal, render);
  return { record: { ...record, content: record.content }, extracted };
}

export async function extractDocument(persistence: Persistence, directory: string,
  args: DocumentExtractionRequest, signal: AbortSignal,
  authorize: () => Promise<boolean>, render = false, retain?: (extracted: DocumentTextExtraction) => Promise<unknown>): Promise<ToolExecution> {
  if (!Number.isSafeInteger(args.firstPage) || args.firstPage < 1 || !Number.isSafeInteger(args.count) || args.count < 1 || args.count > 20)
    throw new Error('Extract requires a first page and a count between 1 and 20.');
  const read = await readDocument(persistence, directory, args, signal, authorize, render);
  if (!read) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before extraction.' } };
  const { record, extracted } = read;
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
  const pages = [], changes: KnowledgeChange[] = [];
  const previewCharacters = Math.floor(16_000 / Math.max(1, extracted.pages.length));
  const prepared = documentPageChanges(record, extracted);
  for (const [index, page] of extracted.pages.entries()) {
    signal.throwIfAborted();
    const change = prepared[index]!, { recordId, revisionId } = change;
    if (!retain && !await persistence.knowledge('inspect', recordId, revisionId)) changes.push(change);
    pages.push({ page: page.page, recordId, revisionId, characters: page.text.length,
      text: page.text.slice(0, previewCharacters), textTruncated: page.text.length > previewCharacters,
      coverage: page.text ? 'text-extracted' : 'needs-visual-review' });
  }
  signal.throwIfAborted();
  if (!await authorize()) throw new Error('Stopped before retaining extracted text.');
  if (!await persistence.knowledge('inspect', record.recordId, record.revisionId)) throw new Error('The document evidence is no longer available.');
  if (retain) await retain(extracted);
  else if (changes.length) {
    const commandId = identity(['document-pages-command', ...changes.map(change => change.revisionId)]);
    await persistence.knowledge('commit', { id: commandId, causeId: commandId, changes });
  }
  const last = extracted.pages.at(-1)!.page;
  return { outcome: 'succeeded', released: true, value: { parser: extracted.parser, source: { recordId: record.recordId, revisionId: record.revisionId }, totalPages: extracted.totalPages, pages,
    nextPage: last < extracted.totalPages ? last + 1 : null, visualCoverage: 'not-assessed',
    qualification: 'Mechanical text extraction. Reading order and character decoding may be imperfect. No OCR or visual interpretation. Inspect a page record for its complete text when textTruncated is true.' } };
}

export async function findDocument(persistence: Persistence, directory: string, args: DocumentFindRequest, signal: AbortSignal,
  authorize: () => Promise<boolean>, retain?: (extracted: DocumentTextExtraction) => Promise<unknown>): Promise<ToolExecution> {
  const range = documentFindRange(args);
  const read = await readDocument(persistence, directory, { ...args, ...range }, signal, authorize);
  if (!read) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before document search.' } };
  const { record, extracted } = read, { changes, ...found } = findDocumentPageChanges(record, extracted, range.queries);
  signal.throwIfAborted();
  if (!await authorize()) throw new Error('Stopped before retaining document matches.');
  if (!await persistence.knowledge('inspect', record.recordId, record.revisionId)) throw new Error('The document evidence is no longer available.');
  if (retain) await retain(extracted);
  else {
    const missing: KnowledgeChange[] = [];
    for (const change of changes) if (!await persistence.knowledge('inspect', change.recordId, change.revisionId)) missing.push(change);
    signal.throwIfAborted();
    if (missing.length) {
      const id = identity(['document-pages-command', ...missing.map(change => change.revisionId)]);
      await persistence.knowledge('commit', { id, causeId: id, changes: missing });
    }
  }
  const last = extracted.pages.at(-1)!.page;
  return { outcome: 'succeeded', released: true, value: { parser: extracted.parser,
    source: { recordId: record.recordId, revisionId: record.revisionId }, totalPages: extracted.totalPages, ...found,
    searchedPages: { firstPage: range.firstPage, lastPage: last, count: extracted.pages.length },
    complete: last === extracted.totalPages, nextPage: last < extracted.totalPages ? last + 1 : null,
    retainedPages: changes.map(change => ({ recordId: change.recordId, revisionId: change.revisionId })), visualCoverage: 'not-assessed',
    qualification: 'Mechanical text search only. Reading order and character decoding may be imperfect. No OCR or visual interpretation. Matches include the retained page qualification and exact UTF-16 record offsets. Only pages containing returned matches are retained as interpretations; the original PDF bytes remain retained. Inspect a matched page for context beyond its returned passage.' } };
}
