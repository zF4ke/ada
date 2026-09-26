import { Worker } from 'node:worker_threads';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// Run with the packaged Node executable to verify shipped parser/font/native dependencies.
const root = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada-verification', 'resources/server');
const bytes = await readFile('output/pdf/ada-architecture.pdf');
async function run(render) {
  const worker = new Worker(resolve(root, 'document-worker.mjs'), { workerData: { bytes, firstPage: 1, count: 1, render } });
  try {
    const result = await new Promise((accept, reject) => {
      worker.once('message', accept); worker.once('error', reject);
      worker.once('exit', () => reject(new Error('Parser exited without a result.')));
    });
    assert.equal(result.error, undefined); return result;
  } finally { await worker.terminate(); }
}
const text = await run(false); assert.ok(text.pages[0].text.includes('Ada'));
const image = await run(true); assert.ok(image.image.byteLength > 1000);
await mkdir('tmp/documents', { recursive: true });
await writeFile('tmp/documents/packaged-pdf-page.png', image.image);
console.log(JSON.stringify({ parser: text.parser, pages: text.totalPages, extractedCharacters: text.pages[0].text.length,
  imageBytes: image.image.byteLength, screenshot: 'tmp/documents/packaged-pdf-page.png' }));
