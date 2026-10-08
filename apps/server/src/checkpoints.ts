import { currentStorageSchema, minimumCheckpointStorageSchema } from '../../../packages/protocol/src/storage-schema.ts';
import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Persistence } from './persistence.ts';
import { KnowledgeAssets } from './knowledge/assets.ts';
import { setTimeout as delay } from 'node:timers/promises';
import type { Checkpoint, CheckpointEntry, CheckpointFile as FileIdentity } from '../../../packages/protocol/src/recovery.ts';
import type { BuildIdentity } from '../../../packages/protocol/src/recovery.ts';
import { buildIdentity } from './build-identity.ts';
import type { ModelConfiguration } from '../../../packages/protocol/src/models.ts';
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
    if (schema < minimumCheckpointStorageSchema || schema > currentStorageSchema) throw new Error('The checkpoint schema requires a different Ada version.');
    const imports = schema >= 12 ? "SELECT asset_hash FROM source_import WHERE source_path<>''" : 'SELECT asset_hash FROM source_import';
    const assets = db.prepare(`SELECT hash,bytes FROM managed_asset WHERE hash IN (
      SELECT hash FROM knowledge_asset UNION ${imports}
      UNION SELECT json_extract(a.value,'$.hash') FROM knowledge_revision r,json_each(r.attributes_json,'$.attachments') a) ORDER BY hash`).all() as FileIdentity[];
    return { schema, assets };
  } finally { db.close(); }
}

/** A point becomes visible only after its database and complete asset set pass verification. */
export class Checkpoints {
  private readonly root: string;
  private busy = false;
  constructor(dataDirectory: string, private readonly persistence: Pick<Persistence, 'backup' | 'knowledge'>, private readonly build: string | BuildIdentity = buildIdentity) {
    this.root = resolve(dataDirectory, 'checkpoints');
  }
  private async directory() {
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink()) throw new Error('Checkpoint storage cannot be a link.');
  }
  async whenIdle() { while (this.busy) await delay(10); }
  async modelConfiguration(id: string, validateHistory: (database: string) => Promise<unknown>) {
    return this.withVerified(id, async path => {
      const database = join(path, 'ada.sqlite'); await validateHistory(database);
      const db = new Database(database, { readonly: true, fileMustExist: true });
      try {
        const row = db.prepare('SELECT value FROM model_configuration WHERE singleton=1').get() as { value: string } | undefined;
        if (!row) throw new Error('This checkpoint has no saved model settings.');
        return JSON.parse(row.value) as ModelConfiguration;
      } finally { db.close(); }
    });
  }
  async withVerified<T>(id: string, use: (directory: string, checkpoint: Checkpoint) => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Wait for the current checkpoint operation to finish.');
    this.busy = true;
    try { const checkpoint = await this.verify(id); return await use(join(this.root, id), checkpoint); }
    finally { this.busy = false; }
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
      const checkpoint: Checkpoint = { version: 1, id, createdAt: new Date().toISOString(), runtimeVersion: typeof this.build === 'string' ? this.build : this.build.version,
        ...(typeof this.build === 'string' ? {} : { build: this.build }),
        ...contents, database: await fingerprint(path, signal) };
      const manifest = await open(join(staging, 'manifest.json'), 'wx', 0o600);
      try { await manifest.writeFile(JSON.stringify(checkpoint)); await manifest.sync(); } finally { await manifest.close(); }
      await this.verifyDirectory(staging, id, signal);
      signal.throwIfAborted();
      await rename(staging, join(this.root, id));
      try { await this.prune(id); }
      catch { return { ...checkpoint, retentionWarning: 'Checkpoint saved. Older checkpoints could not be cleaned up.' }; }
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
    const erased = await this.persistence.knowledge('erasedRecords');
    const points: CheckpointEntry[] = [];
    for (const id of await readdir(this.root)) {
      if (!identity.test(id)) continue;
      const pinned = await this.pinned(id);
      try {
        const checkpoint = await this.verify(id);
        const db = new Database(join(this.root, id, 'ada.sqlite'), { readonly: true, fileMustExist: true });
        let deletedRecords: number;
        try { deletedRecords = (db.prepare('SELECT count(*) AS n FROM knowledge_record WHERE deleted_at IS NULL AND record_id IN (SELECT value FROM json_each(?))').get(JSON.stringify(erased)) as { n: number }).n; }
        finally { db.close(); }
        points.push({ id, pinned, checkpoint, deletedRecords });
      }
      catch { points.push({ id, pinned, error: 'This checkpoint is incomplete or failed verification.' }); }
    }
    return points.sort((a, b) => (b.checkpoint?.createdAt ?? '').localeCompare(a.checkpoint?.createdAt ?? ''));
  }
  private async pinned(id: string) {
    try { await lstat(join(this.root, id, 'pinned')); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  }
  async remove(id: string) {
    if (!identity.test(id)) throw new Error('Invalid checkpoint identity.');
    if (this.busy) throw new Error('Wait for the current checkpoint operation to finish.');
    this.busy = true;
    try {
      await this.directory();
      const path = resolve(this.root, id);
      if (dirname(path) !== this.root) throw new Error('Invalid checkpoint removal path.');
      try { if ((await lstat(path)).isSymbolicLink()) throw new Error('Checkpoint removal cannot follow a link.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
      await rm(path, { recursive: true });
    } finally { this.busy = false; }
  }
  async pin(id: string, pinned: boolean) {
    if (this.busy) throw new Error('Wait for the current checkpoint operation to finish.');
    this.busy = true;
    try {
      await this.verify(id);
      const path = join(this.root, id, 'pinned');
      if (pinned) {
        const file = await open(path, 'a', 0o600);
        try { await file.sync(); } finally { await file.close(); }
      } else await rm(path, { force: true });
    } finally { this.busy = false; }
  }
  private async prune(newestId: string) {
    // Publish and verify the replacement before considering removal. Invalid points
    // remain visible for diagnosis and never count toward the three usable copies.
    const points = await this.list();
    if (!points.some(point => point.id === newestId && point.checkpoint)) throw new Error('The replacement checkpoint is not usable.');
    const unpinned = points.filter(point => !point.pinned && point.checkpoint);
    const keep = new Set([newestId, ...unpinned.filter(point => point.id !== newestId).slice(0, 2).map(point => point.id)]);
    for (const point of unpinned) {
      if (keep.has(point.id)) continue;
      const path = resolve(this.root, point.id);
      if (!identity.test(point.id) || dirname(path) !== this.root || (await lstat(path)).isSymbolicLink()) throw new Error('Invalid checkpoint removal path.');
      await rm(path, { recursive: true });
    }
  }
}
