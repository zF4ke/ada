import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Persistence } from '../persistence.ts';
import { openStoredFile, readStoredFile, writeStoredFile, writeStoredChunks } from '../../../../packages/security/src/files.ts';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
/** File bytes are verified before any canonical asset reference is committed. */
export class KnowledgeAssets {
  private readonly root: string;
  constructor(dataDirectory: string, private readonly persistence: Pick<Persistence, 'knowledge'>) { this.root = resolve(dataDirectory, 'assets'); }
  private path(hash: string) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid asset identity.');
    return join(this.root, hash.slice(0, 2), hash);
  }
  private async directory(hash: string, create: boolean) {
    const parent = join(this.root, hash.slice(0, 2));
    if (create) await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink()) throw new Error('Managed asset storage cannot be a link.');
    if (create) await mkdir(parent, { recursive: true });
    if ((await lstat(parent)).isSymbolicLink()) throw new Error('Managed asset storage cannot traverse a link.');
    return parent;
  }
  async read(hash: string, expectedBytes: number) {
    const path = this.path(hash); await this.directory(hash, false);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The managed asset is missing or has changed.');
    const bytes = await readStoredFile(path, expectedBytes, false);
    if (bytes.length !== expectedBytes || digest(bytes) !== hash) throw new Error('The managed asset failed content verification.');
    return bytes;
  }
  async remove(hash: string) {
    const path = this.path(hash);
    try {
      await this.directory(hash, false);
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Managed asset removal cannot follow a link.');
      await rm(path);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  async stage(bytes: Buffer) {
    const hash = digest(bytes), path = this.path(hash), parent = await this.directory(hash, true);
    let exists = false;
    try { await lstat(path); exists = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!exists) {
      const temporary = join(parent, `${hash}.${randomUUID()}.staging`);
      try {
        await writeStoredFile(temporary, bytes);
        const staged = await readStoredFile(temporary, bytes.length, false);
        if (digest(staged) !== hash || staged.length !== bytes.length) throw new Error('The staged asset failed verification.');
        await rename(temporary, path);
      } finally { await rm(temporary, { force: true }); }
    }
    await this.read(hash, bytes.length);
    await this.persistence.knowledge('registerAsset', { hash, bytes: bytes.length, path });
    return { hash, bytes: bytes.length };
  }
  async openVerified(hash: string, expectedBytes: number, signal: AbortSignal) {
    const path = this.path(hash); await this.directory(hash, false);
    if ((await lstat(path)).isSymbolicLink()) throw new Error('Managed assets cannot be links.');
    const file = await openStoredFile(path, false);
    try {
      const before = await file.stat(), digest = createHash('sha256'), buffer = Buffer.alloc(64 * 1024);
      if (!before.isFile() || before.size !== expectedBytes) throw new Error('The managed asset size changed.');
      let position = 0;
      while (true) {
        signal.throwIfAborted();
        const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        digest.update(buffer.subarray(0, bytesRead)); position += bytesRead;
      }
      const after = await file.stat();
      if (position !== expectedBytes || digest.digest('hex') !== hash || before.mtimeMs !== after.mtimeMs) throw new Error('The managed asset failed content verification.');
      return file;
    } catch (error) { await file.close(); throw error; }
  }
  /** Snapshot large imports without loading the whole file into memory. */
  async stageFile(source: string, signal: AbortSignal) {
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink() || (await lstat(source)).isSymbolicLink()) throw new Error('Import storage cannot be a link.');
    const temporary = join(this.root, `${randomUUID()}.staging`), input = await openStoredFile(source);
    try {
      const before = await input.stat();
      if (!before.isFile() || !before.size) throw new Error('Import a nonempty regular file.');
      const digest = createHash('sha256');
      let bytes = 0;
      const chunks = async function* () {
        const buffer = Buffer.alloc(64 * 1024);
        while (true) {
          signal.throwIfAborted();
          const { bytesRead } = await input.read(buffer, 0, buffer.length, bytes);
          if (!bytesRead) break;
          const chunk = buffer.subarray(0, bytesRead); digest.update(chunk); bytes += bytesRead; yield chunk;
        }
        const after = await input.stat();
        if (before.size !== bytes || after.size !== bytes || before.mtimeMs !== after.mtimeMs) throw new Error('The import file changed while being copied.');
      };
      await writeStoredChunks(temporary, before.size, chunks(), signal);
      const hash = digest.digest('hex'), path = this.path(hash); await this.directory(hash, true);
      try { await lstat(path); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; await rename(temporary, path); }
      const verified = await this.openVerified(hash, bytes, signal); await verified.close();
      await this.persistence.knowledge('registerAsset', { hash, bytes, path });
      return { hash, bytes };
    } finally { await input.close(); await rm(temporary, { force: true }); }
  }
}
