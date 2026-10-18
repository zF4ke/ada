import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { Transform, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { writeStoredChunks, type StoredReader } from '../../../../packages/security/src/files.ts';
export async function fileIdentity(path: string, signal: AbortSignal) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Knowledge transfer requires a regular file.');
  const digest = createHash('sha256'); let bytes = 0;
  const file = await open(path, 'r');
  try {
    const input = file.createReadStream({ autoClose: false });
    for await (const chunk of input) { signal.throwIfAborted(); digest.update(chunk); bytes += chunk.length; }
    const after = await file.stat();
    if (after.size !== bytes || after.mtimeMs !== info.mtimeMs) throw new Error('The transfer file changed.');
    return { hash: digest.digest('hex'), bytes };
  } finally { await file.close(); }
}
export async function download(response: Response, path: string, limit: number, signal: AbortSignal, expectedHash?: string, protectedAsset = false, onBytes?: (bytes: number) => void) {
  if (!response.ok || !response.body) throw new Error(response.status === 401 ? 'This device is no longer paired. Connect it again.' : 'The other Ada server could not provide its knowledge.');
  let size = 0; const digest = createHash('sha256');
  if (protectedAsset) {
    const reader = response.body.getReader();
    try {
      const chunks = async function* () {
        while (true) {
          signal.throwIfAborted(); const next = await reader.read(); if (next.done) break;
          const bytes = Buffer.from(next.value); size += bytes.length;
          if (size > limit) throw new Error('The knowledge transfer exceeded its declared size.');
          digest.update(bytes); onBytes?.(bytes.length); yield bytes;
        }
      };
      await writeStoredChunks(path, limit, chunks(), signal);
      if (expectedHash && digest.digest('hex') !== expectedHash) throw new Error('The transferred file failed verification.');
      return size;
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  const bounded = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length;
    if (size > limit) { callback(new Error('The knowledge transfer exceeded its declared size.')); return; }
    digest.update(chunk); onBytes?.(chunk.length); callback(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), bounded, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
  if (expectedHash && digest.digest('hex') !== expectedHash) throw new Error('The transferred file failed verification.');
  return size;
}
export function readStream(path: string) { return createReadStream(path); }
export function storedStream(file: StoredReader, signal: AbortSignal) {
  return Readable.from((async function* () {
    let offset = 0;
    try {
      while (true) {
        signal.throwIfAborted(); const buffer = Buffer.alloc(64 * 1024);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset); if (!bytesRead) break;
        offset += bytesRead; yield buffer.subarray(0, bytesRead);
      }
    } finally { await file.close(); }
  })());
}
