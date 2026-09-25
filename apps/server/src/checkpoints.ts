import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Persistence } from './persistence.ts';
import { KnowledgeAssets } from './knowledge/assets.ts';

type FileIdentity = { hash: string; bytes: number };
export type Checkpoint = {
  version: 1; id: string; createdAt: string; runtimeVersion: string; schema: number;
  database: FileIdentity; assets: FileIdentity[];
};
const identity = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const noSignal = new AbortController().signal;

async function regularFile(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Checkpoint content must be a regular file.');
}
async function fingerprint(path: string, signal: AbortSignal): Promise<FileIdentity> {
  await regularFile(path);
  const file = await open(path, 'r'), hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024);
  let bytes = 0;
  try {
    const before = await file.stat();
    while (true) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(buffer, 0, buffer.length, bytes);
      if (!bytesRead) break;
      hash.update(buffer.subarray(0, bytesRead)); bytes += bytesRead;
    }
    const after = await file.stat();
    if (before.size !== bytes || after.size !== bytes || before.mtimeMs !== after.mtimeMs) throw new Error('Checkpoint content changed during verification.');
    return { hash: hash.digest('hex'), bytes };
  } finally { await file.close(); }
}
function databaseContents(path: string) {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    vector.load(db);
    const foreignKeys = db.pragma('foreign_key_check') as unknown[];
    if (db.pragma('integrity_check', { simple: true }) !== 'ok' || foreignKeys.length) throw new Error('The checkpoint database failed integrity checks.');
    const schema = Number(db.pragma('user_version', { simple: true }));
    if (schema !== 11) throw new Error('The checkpoint schema requires a different Ada version.');
    const assets = db.prepare(`SELECT hash,bytes FROM managed_asset WHERE hash IN (
      SELECT hash FROM knowledge_asset UNION SELECT asset_hash FROM source_import) ORDER BY hash`).all() as FileIdentity[];
    return { schema, assets };
  } finally { db.close(); }
}

/** A point becomes visible only after its database and complete asset set pass verification. */
export class Checkpoints {
  private readonly root: string;
  private busy = false;
  constructor(dataDirectory: string, private readonly persistence: Pick<Persistence, 'backup' | 'knowledge'>, private readonly runtimeVersion: string) {
    this.root = resolve(dataDirectory, 'checkpoints');
  }
  private async directory() {
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink()) throw new Error('Checkpoint storage cannot be a link.');
  }
  async create(signal = noSignal, id: string = randomUUID()): Promise<Checkpoint> {
    if (!identity.test(id)) throw new Error('Invalid checkpoint identity.');
    if (this.busy) throw new Error('A checkpoint is already being created.');
    this.busy = true;
    const staging = join(this.root, `${id}.${randomUUID()}.staging`);
    let created = false;
    try {
      await this.directory(); signal.throwIfAborted();
      let exists = false;
      try { await lstat(join(this.root, id)); exists = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (exists) return this.verify(id, signal);
      await mkdir(staging); created = true;
      const path = join(staging, 'ada.sqlite');
      await this.persistence.backup(path);
      signal.throwIfAborted();
      const contents = databaseContents(path), source = new KnowledgeAssets(dirname(this.root), this.persistence);
      await mkdir(join(staging, 'assets'));
      for (const asset of contents.assets) {
        const input = await source.openVerified(asset.hash, asset.bytes, signal);
        try {
          const output = await open(join(staging, 'assets', asset.hash), 'wx', 0o600);
          try {
            const buffer = Buffer.alloc(64 * 1024); let offset = 0;
            while (true) {
              signal.throwIfAborted();
              const { bytesRead } = await input.read(buffer, 0, buffer.length, offset);
              if (!bytesRead) break;
              await output.writeFile(buffer.subarray(0, bytesRead)); offset += bytesRead;
            }
            await output.sync();
          } finally { await output.close(); }
        } finally { await input.close(); }
      }
      const dbFile = await open(path, 'r+');
      try { await dbFile.sync(); } finally { await dbFile.close(); }
      const checkpoint: Checkpoint = { version: 1, id, createdAt: new Date().toISOString(), runtimeVersion: this.runtimeVersion,
        ...contents, database: await fingerprint(path, signal) };
      const manifest = await open(join(staging, 'manifest.json'), 'wx', 0o600);
      try { await manifest.writeFile(JSON.stringify(checkpoint)); await manifest.sync(); } finally { await manifest.close(); }
      await this.verifyDirectory(staging, id, signal);
      signal.throwIfAborted();
      await rename(staging, join(this.root, id));
      return checkpoint;
    } finally {
      try {
        // Only this invocation's generated staging directory is eligible for removal.
        if (dirname(resolve(staging)) !== this.root || !identity.test(id)) throw new Error('Invalid checkpoint staging path.');
        if (created) await rm(staging, { recursive: true, force: true });
      } finally { this.busy = false; }
    }
  }
  private async verifyDirectory(path: string, id: string, signal: AbortSignal): Promise<Checkpoint> {
    if ((await lstat(path)).isSymbolicLink() || (await lstat(join(path, 'assets'))).isSymbolicLink()) throw new Error('Checkpoint directories cannot be links.');
    const manifestPath = join(path, 'manifest.json'); await regularFile(manifestPath);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Checkpoint;
    if (manifest.version !== 1 || manifest.id !== id || !Number.isFinite(Date.parse(manifest.createdAt)) || typeof manifest.runtimeVersion !== 'string') throw new Error('Invalid checkpoint manifest.');
    const databasePath = join(path, 'ada.sqlite'), actual = await fingerprint(databasePath, signal);
    if (actual.hash !== manifest.database?.hash || actual.bytes !== manifest.database?.bytes) throw new Error('Checkpoint database content does not match its manifest.');
    const contents = databaseContents(databasePath);
    if (contents.schema !== manifest.schema || JSON.stringify(contents.assets) !== JSON.stringify(manifest.assets)) throw new Error('Checkpoint asset references do not match the database.');
    for (const asset of contents.assets) {
      if (!/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('Invalid checkpoint asset identity.');
      const actual = await fingerprint(join(path, 'assets', asset.hash), signal);
      if (actual.hash !== asset.hash || actual.bytes !== asset.bytes) throw new Error('Checkpoint asset content does not match its manifest.');
    }
    return manifest;
  }
  async verify(id: string, signal = noSignal) {
    if (!identity.test(id)) throw new Error('Invalid checkpoint identity.');
    await this.directory();
    return this.verifyDirectory(join(this.root, id), id, signal);
  }
  async list() {
    await this.directory();
    const points: { id: string; checkpoint?: Checkpoint; error?: string }[] = [];
    for (const id of await readdir(this.root)) {
      if (!identity.test(id)) continue;
      try { points.push({ id, checkpoint: await this.verify(id) }); }
      catch { points.push({ id, error: 'This checkpoint is incomplete or failed verification.' }); }
    }
    return points.sort((a, b) => (b.checkpoint?.createdAt ?? '').localeCompare(a.checkpoint?.createdAt ?? ''));
  }
}
