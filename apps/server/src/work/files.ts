import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Resource } from '../../../../packages/protocol/src/work.ts';
import { replaceFileText, selectFileLines, type FileLineRange } from './file-edit.ts';

export type FileReference = { path: string; hash: string; bytes: number };
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export class WorkspaceFiles {
  constructor(readonly root: string) {}
  async initialize() { await mkdir(this.root, { recursive: true }); }
  async path(name: string, allowRoot = false): Promise<string> {
    if (typeof name !== 'string' || isAbsolute(name) || name.includes('\0') || name.includes(':')) throw new Error('Use a relative workspace path.');
    if ((await lstat(this.root)).isSymbolicLink()) throw new Error('The task workspace cannot be a link.');
    const root = await realpath(this.root), target = resolve(root, name), rel = relative(root, target);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !allowRoot && !rel) throw new Error('The path is outside this workspace.');
    let cursor = root;
    for (const part of rel.split(sep).filter(Boolean)) {
      // Reject Windows aliases and device names rather than give one file several claim identities.
      if (/[. ]$/.test(part) || /~[0-9]+(?:\.|$)/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)) throw new Error('Unsupported Windows path alias.');
      cursor = join(cursor, part);
      const stat = await lstat(cursor).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (stat?.isSymbolicLink()) throw new Error('Workspace links require an explicit external-file adapter.');
    }
    return target;
  }
  async resource(name: string, mode: Resource['mode']): Promise<Resource> {
    const path = await this.path(name, true);
    return { key: `local/fs/${path.replaceAll('\\', '/').toLowerCase().replace(/\/$/, '')}`, mode };
  }
  async read(name: string, range?: FileLineRange) {
    const path = await this.path(name), stat = await lstat(path);
    if (!stat.isFile()) throw new Error('This path is not a file.');
    if (stat.size > 4_000_000) throw new Error('This file needs a chunked reader.');
    const bytes = await readFile(path);
    return { path: name, hash: digest(bytes), bytes: bytes.length, ...selectFileLines(new TextDecoder('utf8', { fatal: true }).decode(bytes), range) };
  }
  async edit(name: string, oldString: string, newString: string, signal: AbortSignal, expectedHash?: string): Promise<FileReference> {
    signal.throwIfAborted();
    const current = await this.read(name);
    if (expectedHash !== undefined && expectedHash !== current.hash) throw new Error('The file changed. Read its current contents before editing.');
    const bytes = await this.verifiedBytes(name, current.hash, signal);
    const original = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return this.write(name, replaceFileText(original, oldString, newString), current.hash, signal);
  }
  private async bytes(name: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const file = await open(await this.path(name), 'r');
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > 20_000_000) throw new Error('Choose a regular workspace file up to 20 MB.');
      const buffer = Buffer.alloc(before.size + 1); let length = 0;
      while (length < buffer.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break; length += bytesRead;
      }
      const after = await file.stat();
      if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The file changed while reading. Inspect it again.');
      return buffer.subarray(0, length);
    } finally { await file.close(); }
  }
  async inspect(name: string, signal?: AbortSignal): Promise<FileReference> {
    signal?.throwIfAborted();
    const file = await open(await this.path(name), 'r'), hash = createHash('sha256');
    let bytes = 0;
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > 512 * 1024 * 1024) throw new Error('Choose a regular workspace file up to 512 MB.');
      for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 })) {
        signal?.throwIfAborted(); bytes += chunk.length;
        if (bytes > before.size) throw new Error('The file grew during inspection.');
        hash.update(chunk);
      }
      const after = await file.stat();
      if (bytes !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The file changed during inspection.');
      return { path: name, hash: hash.digest('hex'), bytes };
    } finally { await file.close(); }
  }
  async createBinary(name: string, bytes: Buffer, signal: AbortSignal): Promise<FileReference> {
    signal.throwIfAborted();
    if (bytes.length > 20_000_000) throw new Error('Choose a file up to 20 MB.');
    const path = await this.path(name); await mkdir(dirname(path), { recursive: true });
    const temporary = join(dirname(path), `.ada-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx');
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      signal.throwIfAborted();
      // Publish without replacing an existing path, even if another writer created it while staging.
      await link(temporary, path);
      const observed = await this.inspect(name, signal);
      if (observed.hash !== digest(bytes)) throw new Error('Downloaded file verification failed after writing.');
      return observed;
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async createStream(name: string, chunks: AsyncIterable<Buffer>, signal: AbortSignal, expected?: { hash: string; bytes: number }, beforePublish?: () => Promise<boolean>): Promise<FileReference> {
    signal.throwIfAborted();
    const path = await this.path(name); await mkdir(dirname(path), { recursive: true });
    const temporary = join(dirname(path), `.ada-${randomUUID()}.tmp`), hash = createHash('sha256');
    let bytes = 0;
    try {
      const file = await open(temporary, 'wx');
      try {
        for await (const chunk of chunks) { signal.throwIfAborted(); await file.writeFile(chunk); hash.update(chunk); bytes += chunk.length; }
        await file.sync();
      } finally { await file.close(); }
      signal.throwIfAborted();
      const generatedHash = hash.digest('hex');
      if (expected && (generatedHash !== expected.hash || bytes !== expected.bytes)) throw new Error('The source artifact changed before delivery.');
      const verified = createHash('sha256'), input = await open(temporary, 'r');
      try { for await (const chunk of input.createReadStream({ autoClose: false })) { signal.throwIfAborted(); verified.update(chunk); } }
      finally { await input.close(); }
      if (verified.digest('hex') !== generatedHash) throw new Error('Generated file verification failed.');
      if (beforePublish && !await beforePublish()) throw new Error('The task changed before publication.');
      signal.throwIfAborted(); await link(temporary, path);
      return { path: name, hash: generatedHash, bytes };
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async copyVerified(source: WorkspaceFiles, reference: FileReference, destination: string, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<FileReference> {
    if (!Number.isSafeInteger(reference.bytes) || reference.bytes < 0 || reference.bytes > 512 * 1024 * 1024) throw new Error('Use a delivered file up to 512 MB.');
    const sourceFile = await open(await source.path(reference.path), 'r');
    try {
      const before = await sourceFile.stat();
      if (!before.isFile() || before.size !== reference.bytes) throw new Error('The source artifact changed after delivery.');
      const chunks = async function* () {
        let size = 0;
        for await (const chunk of sourceFile.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 })) {
          signal.throwIfAborted(); size += chunk.length; if (size > reference.bytes) throw new Error('The source artifact grew during transfer.'); yield Buffer.from(chunk);
        }
        const after = await sourceFile.stat();
        if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || !await authorize()) throw new Error('The artifact or task changed before publication.');
      };
      const existing = await lstat(await this.path(destination)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (existing) {
        await source.verifyLarge(reference, signal);
        await this.verifyLarge({ ...reference, path: destination }, signal);
        if (!await authorize()) throw new Error('The existing destination or task changed.');
        return { ...reference, path: destination };
      }
      return await this.createStream(destination, chunks(), signal, reference, authorize);
    } finally { await sourceFile.close(); }
  }
  async verifyLarge(reference: FileReference, signal: AbortSignal): Promise<FileReference> {
    if (!/^[a-f0-9]{64}$/.test(reference.hash) || !Number.isSafeInteger(reference.bytes) || reference.bytes < 0 || reference.bytes > 512 * 1024 * 1024) throw new Error('Invalid delivered file reference.');
    const file = await open(await this.path(reference.path), 'r'), hash = createHash('sha256');
    let size = 0;
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size !== reference.bytes) throw new Error('The delivered file changed.');
      for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 })) { signal.throwIfAborted(); size += chunk.length; if (size > reference.bytes) throw new Error('The delivered file grew.'); hash.update(chunk); }
      const after = await file.stat();
      if (size !== reference.bytes || hash.digest('hex') !== reference.hash || before.mtimeMs !== after.mtimeMs || after.size !== before.size) throw new Error('The delivered file changed.');
      return reference;
    } finally { await file.close(); }
  }
  async verifiedBytes(name: string, expectedHash: string, signal?: AbortSignal) {
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error('Use the file hash from an observed file inspection.');
    const bytes = await this.bytes(name, signal);
    if (digest(bytes) !== expectedHash) throw new Error('The file changed. Inspect its current contents before uploading.');
    return bytes;
  }
  async list(name = '') {
    const path = await this.path(name, true);
    return (await readdir(path, { withFileTypes: true })).map(entry => ({ name: entry.name, kind: entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? 'directory' : 'file' }));
  }
  async write(name: string, text: string, expectedHash: string | null, signal: AbortSignal): Promise<FileReference> {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 4_000_000) throw new Error('Write UTF-8 text of at most 4,000,000 bytes.');
    if (expectedHash !== null && !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error('expectedHash must be the destination file\'s observed SHA-256 hash, or JSON null to create a new file.');
    signal.throwIfAborted();
    const path = await this.path(name);
    const current = await readFile(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if ((current ? digest(current) : null) !== expectedHash) throw new Error(current
      ? `The destination file changed. Read ${JSON.stringify(name)} and use its hash before writing.`
      : `The destination ${JSON.stringify(name)} does not exist. Use expectedHash: null to create it. Do not use another file's hash.`);
    await mkdir(dirname(path), { recursive: true });
    const temporary = join(dirname(path), `.ada-${randomUUID()}.tmp`), bytes = Buffer.from(text, 'utf8');
    try {
      const file = await open(temporary, 'wx');
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      // Check again after staging. Ada's claims exclude its other writers; outside edits remain observable conflicts.
      const latest = await readFile(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if ((latest ? digest(latest) : null) !== expectedHash) throw new Error('The file changed while preparing the write.');
      signal.throwIfAborted();
      await rename(temporary, path);
      const observed = await readFile(path);
      if (digest(observed) !== digest(bytes)) throw new Error('File verification failed after writing.');
      return { path: name, hash: digest(observed), bytes: observed.length };
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async verify(reference: FileReference) {
    const bytes = await readFile(await this.path(reference.path));
    return digest(bytes) === reference.hash && bytes.length === reference.bytes;
  }
}
