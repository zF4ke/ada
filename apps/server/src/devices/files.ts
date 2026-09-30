import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { Transform, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
export async function download(response: Response, path: string, limit: number, signal: AbortSignal, expectedHash?: string) {
  if (!response.ok || !response.body) throw new Error(response.status === 401 ? 'This device is no longer paired. Connect it again.' : 'The other Ada server could not provide its knowledge.');
  let size = 0; const digest = createHash('sha256');
  const bounded = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length;
    if (size > limit) { callback(new Error('The knowledge transfer exceeded its declared size.')); return; }
    digest.update(chunk); callback(null, chunk);
  } });
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>), bounded, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
  if (expectedHash && digest.digest('hex') !== expectedHash) throw new Error('The transferred file failed verification.');
  return size;
}
export function readStream(path: string) { return createReadStream(path); }
