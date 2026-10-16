import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { dataKeyFor } from './data-key.ts';

const magic = Buffer.from('ADAFILE1'), chunkBytes = 64 * 1024, headerBytes = 64;
const maximumBytes = chunkBytes * (2 ** 32 - 2);
export type StoredReader = {
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number; buffer: Buffer }>;
  stat(): Promise<Stats>;
  close(): Promise<void>;
};
const nonce = (ordinal: number) => { const bytes = Buffer.alloc(12); bytes.writeUInt32BE(ordinal, 8); return bytes; };
const fileKey = (key: Buffer, salt: Buffer) => Buffer.from(hkdfSync('sha256', key, salt, 'Ada/file/v1', 32));

async function exact(file: FileHandle, length: number, position: number) {
  const result = Buffer.alloc(length); let read = 0;
  while (read < length) {
    const next = await file.read(result, read, length - read, position + read);
    if (!next.bytesRead) throw new Error('The encrypted file was truncated.'); read += next.bytesRead;
  }
  return result;
}

/** Authenticate each chunk before exposing bytes, including reads resumed in the middle of an import. */
export async function openStoredFile(path: string, allowPlaintext = true, recoveryKey?: Buffer): Promise<StoredReader> {
  const file = await open(path, 'r');
  let unlocked: Buffer | undefined;
  try {
    const stat = await file.stat(), prefix = Buffer.alloc(8);
    await file.read(prefix, 0, prefix.length, 0);
    if (!prefix.equals(magic)) {
      const expected = recoveryKey ? Buffer.from(recoveryKey) : dataKeyFor(path);
      try { if (!allowPlaintext && expected) throw new Error('A protected file is unexpectedly unencrypted.'); }
      finally { expected?.fill(0); }
      return file;
    }
    const header = await exact(file, headerBytes, 0), size = Number(header.readBigUInt64BE(8));
    if (!Number.isSafeInteger(size) || size < 0 || size > maximumBytes || stat.size !== headerBytes + size + Math.ceil(size / chunkBytes) * 16) throw new Error('The encrypted file has an invalid size.');
    const key = recoveryKey ? Buffer.from(recoveryKey) : dataKeyFor(path);
    if (!key) throw new Error('The encrypted file needs its data key.');
    let derived: Buffer;
    try { derived = fileKey(key, header.subarray(16, 48)); } finally { key.fill(0); }
    unlocked = derived;
    const verify = createDecipheriv('aes-256-gcm', derived, nonce(0));
    verify.setAAD(header.subarray(0, 48)); verify.setAuthTag(header.subarray(48, 64)); verify.final();
    let closed = false;
    return {
      async stat() { const current = await file.stat(); current.size = size; return current; },
      async read(buffer, offset, length, position) {
        if (closed || ![offset, length, position].every(Number.isSafeInteger) || offset < 0 || length < 0 || position < 0 || offset + length > buffer.length) throw new Error('Invalid protected-file read.');
        const count = Math.min(length, Math.max(0, size - position)); let copied = 0;
        while (copied < count) {
          const ordinal = Math.floor((position + copied) / chunkBytes), start = ordinal * chunkBytes, plainBytes = Math.min(chunkBytes, size - start);
          const record = await exact(file, plainBytes + 16, headerBytes + ordinal * (chunkBytes + 16));
          const decipher = createDecipheriv('aes-256-gcm', derived, nonce(ordinal + 1));
          decipher.setAAD(header.subarray(0, 48)); decipher.setAuthTag(record.subarray(plainBytes));
          const bytes = decipher.update(record.subarray(0, plainBytes));
          try {
            if (decipher.final().length || bytes.length !== plainBytes) throw new Error('The protected file has an invalid record.');
            const within = position + copied - start, take = Math.min(count - copied, plainBytes - within);
            bytes.copy(buffer, offset + copied, within, within + take); copied += take;
          } finally { bytes.fill(0); }
        }
        return { bytesRead: copied, buffer };
      },
      async close() { if (!closed) { closed = true; derived.fill(0); await file.close(); } },
    };
  } catch { unlocked?.fill(0); await file.close(); throw new Error('The protected file could not be opened or authenticated.'); }
}

/** Each file has a random derived key; nonce zero authenticates its header and subsequent nonces identify chunks. */
export async function writeStoredChunks(path: string, size: number, input: AsyncIterable<Buffer>, signal?: AbortSignal, recoveryKey?: Buffer) {
  if (!Number.isSafeInteger(size) || size < 0 || size > maximumBytes) throw new Error('The protected file size is invalid.');
  const output = await open(path, 'wx', 0o600);
  let key: Buffer | undefined;
  let derived: Buffer | undefined;
  try {
    key = recoveryKey ? Buffer.from(recoveryKey) : dataKeyFor(path);
    let header: Buffer | undefined;
    if (key) {
      header = Buffer.alloc(headerBytes); magic.copy(header); header.writeBigUInt64BE(BigInt(size), 8); randomBytes(32).copy(header, 16);
      derived = fileKey(key, header.subarray(16, 48));
      const auth = createCipheriv('aes-256-gcm', derived, nonce(0)); auth.setAAD(header.subarray(0, 48)); auth.final(); auth.getAuthTag().copy(header, 48);
      await output.writeFile(header);
    }
    let total = 0, ordinal = 1; let pending: Buffer = Buffer.alloc(0);
    const write = async (bytes: Buffer) => {
      if (!derived || !header) { await output.writeFile(bytes); return; }
      const cipher = createCipheriv('aes-256-gcm', derived, nonce(ordinal++)); cipher.setAAD(header.subarray(0, 48));
      await output.writeFile(Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]));
    };
    for await (const bytes of input) {
      signal?.throwIfAborted(); total += bytes.length;
      if (total > size) throw new Error('The protected file grew during copying.');
      pending = pending.length ? Buffer.concat([pending, bytes]) : bytes;
      while (pending.length >= chunkBytes) { await write(pending.subarray(0, chunkBytes)); pending = pending.subarray(chunkBytes); }
      if (pending.length) pending = Buffer.from(pending);
    }
    if (total !== size) throw new Error('The protected file was truncated during copying.');
    if (pending.length) await write(pending);
    signal?.throwIfAborted(); await output.sync();
  } finally { key?.fill(0); derived?.fill(0); await output.close(); }
}

export async function writeStoredFile(path: string, bytes: Buffer) {
  await writeStoredChunks(path, bytes.length, (async function* () { yield bytes; })());
}

export async function readStoredFile(path: string, maximumBytes = Number.MAX_SAFE_INTEGER, allowPlaintext = true) {
  const file = await openStoredFile(path, allowPlaintext);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > maximumBytes) throw new Error('The protected file exceeds the allowed size.');
    const bytes = Buffer.alloc(before.size); let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('The protected file was truncated.'); offset += bytesRead;
    }
    const after = await file.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('The protected file changed while being read.');
    return bytes;
  } finally { await file.close(); }
}
