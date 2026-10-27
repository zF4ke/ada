import { parentPort, workerData } from 'node:worker_threads';
import { getDocument, version } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

// Parsing runs outside the coordinator so Stop can terminate even a busy parser.
const request = workerData as { bytes: Uint8Array; firstPage: number; count: number; render?: boolean };
try {
  if (!Number.isSafeInteger(request.firstPage) || request.firstPage < 1 || !Number.isSafeInteger(request.count) || request.count < 1 || request.count > 200)
    throw new Error('PDF parsing requires a first page and at most 200 pages.');
  const assets = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const assetDirectory = (name: string) => join(assets, name).replaceAll('\\', '/') + '/';
  const loading = getDocument({ data: request.bytes, useSystemFonts: false,
    useWorkerFetch: false, stopAtErrors: true, verbosity: 0,
    standardFontDataUrl: assetDirectory('standard_fonts'), cMapUrl: assetDirectory('cmaps'),
    cMapPacked: true, wasmUrl: assetDirectory('wasm') });
  try {
    const document = await loading.promise;
    if (request.firstPage > document.numPages) throw new Error('The requested page is outside this document.');
    if (request.render) {
      const page = await document.getPage(request.firstPage), natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(natural.width, natural.height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
      parentPort!.postMessage({ image: canvas.toBuffer('image/png'), page: request.firstPage, totalPages: document.numPages, parser: `pdfjs-dist/${version}` });
      page.cleanup();
    } else {
    const pages: { page: number; text: string }[] = [];
    for (let number = request.firstPage; number <= Math.min(document.numPages, request.firstPage + request.count - 1); number++) {
      const page = await document.getPage(number), content = await page.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      if (text.length > 190_000) throw new Error('A PDF page exceeds the extraction size limit. Use a separate segmented extractor for this page.');
      pages.push({ page: number, text }); page.cleanup();
    }
    parentPort!.postMessage({ pages, totalPages: document.numPages, parser: `pdfjs-dist/${version}` });
    }
  } finally { await loading.destroy(); }
} catch (error) {
  parentPort!.postMessage({ error: error instanceof Error ? error.message : 'Document extraction failed.' });
}
