import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(process.argv[2] ?? 'release/Ada');
await assert.rejects(access(join(root, 'electron.exe')), 'The package must not duplicate its Electron executable.');
const script = `
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
const root = process.argv[1], pdf = process.argv[2];
const require = createRequire(join(root, 'resources/server/main.cjs'));
const Database = require('better-sqlite3'), db = new Database(':memory:');
require('sqlite-vec').load(db);
db.exec('CREATE VIRTUAL TABLE fixture USING vec0(value float[3])');
db.close();
const bytes = new Uint8Array(await readFile(pdf));
const worker = new Worker(join(root, 'resources/server/document-worker.mjs'), { execArgv: [], workerData: { bytes, firstPage: 1, count: 1, render: true } });
const value = await new Promise((resolve, reject) => {
  worker.once('message', resolve); worker.once('error', reject);
  worker.once('exit', code => { if (code) reject(new Error('PDF worker failed: ' + code)); });
});
await worker.terminate();
if (value.error || !value.image?.length || value.totalPages < 1) throw new Error(value.error ?? 'PDF rendering produced no image.');
console.log(JSON.stringify({ nativeStorage: true, vectors: true, pdfRendering: true, pages: value.totalPages, imageBytes: value.image.length }));
`;
const pdf = resolve('output/pdf/ada-manual.pdf');
const result = await promisify(execFile)(join(root, 'resources/server/node.exe'), ['--input-type=module', '-e', script, root, pdf], { windowsHide: true, timeout: 30000 });
console.log(result.stdout.trim());
console.log(`Packaged executable: ${(await stat(join(root, 'Ada.exe'))).size} bytes`);
