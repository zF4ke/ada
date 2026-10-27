import { currentStorageSchema, minimumCheckpointStorageSchema } from '../../../packages/protocol/src/storage-schema.ts';
import { openDatabase } from './security/database.ts';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, rename, rm, statfs } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Persistence } from './persistence.ts';
import { KnowledgeAssets } from './knowledge/assets.ts';
import { setTimeout as delay } from 'node:timers/promises';
import type { Checkpoint, CheckpointEntry, CheckpointFile as FileIdentity } from '../../../packages/protocol/src/recovery.ts';
import type { BuildIdentity } from '../../../packages/protocol/src/recovery.ts';
import { buildIdentity } from './build-identity.ts';
import type { ModelConfiguration } from '../../../packages/protocol/src/models.ts';
import { checkpointDatabaseBytes, checkpointRemovalCandidates, checkpointRetentionPolicy, protectedCheckpoints, type CheckpointRetentionPolicy, type RetentionPoint } from './checkpoint-retention.ts';
import { openStoredFile, readStoredFile, writeStoredFile, writeStoredChunks } from '../../../packages/security/src/files.ts';
import { CheckpointListCache } from './checkpoint-list-cache.ts';
const identity = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const noSignal = new AbortController().signal;

async function regularFile(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Checkpoint content must be a regular file.');
}
async function fingerprint(path: string, signal: AbortSignal, content = false): Promise<FileIdentity> {
  await regularFile(path);
  const file = content ? await openStoredFile(path, false) : await open(path, 'r'), hash = createHash('sha256'), buffer = Buffer.alloc(1024 * 1024);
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
  const db = openDatabase(path, { readonly: true, fileMustExist: true });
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
  private readonly listing: CheckpointListCache;
  private readonly root: string;
  private busy = false;
  constructor(dataDirectory: string, private readonly persistence: Pick<Persistence, 'backup' | 'knowledge'>, private readonly build: string | BuildIdentity = buildIdentity,
    private readonly retention: CheckpointRetentionPolicy = checkpointRetentionPolicy) {
    this.root = resolve(dataDirectory, 'checkpoints');
    this.listing = new CheckpointListCache(this.root);
  }
  private async directory() {
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink()) throw new Error('Checkpoint storage cannot be a link.');
  }
  async whenIdle() { while (this.busy) await delay(10); }
  async retain() {
    if (this.busy) return;
    this.busy = true;
    try { await this.directory(); await this.prune(); }
    finally { this.busy = false; }
  }
  async modelConfiguration(id: string, validateHistory: (database: string) => Promise<unknown>) {
    return this.withVerified(id, async path => {
      const database = join(path, 'ada.sqlite'); await validateHistory(database);
      const db = openDatabase(database, { readonly: true, fileMustExist: true });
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
      // Free eligible old copies before allocating another full SQLite snapshot.
      await this.prune(undefined, true, signal);
      await this.requireSpace();
      await mkdir(staging); created = true;
      const path = join(staging, 'ada.sqlite');
      await this.persistence.backup(path);
      signal.throwIfAborted();
      const contents = databaseContents(path), source = new KnowledgeAssets(dirname(this.root), this.persistence);
      await mkdir(join(staging, 'assets'));
      for (const asset of contents.assets) {
        const input = await source.openVerified(asset.hash, asset.bytes, signal);
        try {
          const chunks = async function* () {
            const buffer = Buffer.alloc(64 * 1024); let offset = 0;
            while (true) {
              signal.throwIfAborted();
              const { bytesRead } = await input.read(buffer, 0, buffer.length, offset);
              if (!bytesRead) break;
              yield buffer.subarray(0, bytesRead); offset += bytesRead;
            }
          };
          await writeStoredChunks(join(staging, 'assets', asset.hash), asset.bytes, chunks(), signal);
        } finally { await input.close(); }
      }
      const dbFile = await open(path, 'r+');
      try { await dbFile.sync(); } finally { await dbFile.close(); }
      const checkpoint: Checkpoint = { version: 1, id, createdAt: new Date().toISOString(), runtimeVersion: typeof this.build === 'string' ? this.build : this.build.version,
        ...(typeof this.build === 'string' ? {} : { build: this.build }),
        ...contents, database: await fingerprint(path, signal) };
      await writeStoredFile(join(staging, 'manifest.json'), Buffer.from(JSON.stringify(checkpoint)));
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
    const manifest = JSON.parse((await readStoredFile(manifestPath)).toString('utf8')) as Checkpoint;
    if (manifest.version !== 1 || manifest.id !== id || !Number.isFinite(Date.parse(manifest.createdAt)) || typeof manifest.runtimeVersion !== 'string') throw new Error('Invalid checkpoint manifest.');
    const databasePath = join(path, 'ada.sqlite'), actual = await fingerprint(databasePath, signal);
    if (actual.hash !== manifest.database?.hash || actual.bytes !== manifest.database?.bytes) throw new Error('Checkpoint database content does not match its manifest.');
    const contents = databaseContents(databasePath);
    if (contents.schema !== manifest.schema || JSON.stringify(contents.assets) !== JSON.stringify(manifest.assets)) throw new Error('Checkpoint asset references do not match the database.');
    for (const asset of contents.assets) {
      if (!/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('Invalid checkpoint asset identity.');
      const actual = await fingerprint(join(path, 'assets', asset.hash), signal, true);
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
        const checkpoint = await this.listing.read(id, () => this.verify(id));
        const db = openDatabase(join(this.root, id, 'ada.sqlite'), { readonly: true, fileMustExist: true });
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
  private async retentionPoints(): Promise<RetentionPoint[]> {
    const points: RetentionPoint[] = [];
    for (const id of await readdir(this.root)) {
      if (!identity.test(id)) continue;
      const path = join(this.root, id);
      try {
        if ((await lstat(path)).isSymbolicLink() || (await lstat(join(path, 'assets'))).isSymbolicLink()) continue;
        const manifestPath = join(path, 'manifest.json'); await regularFile(manifestPath);
        if ((await lstat(manifestPath)).size > 16_000_000) continue;
        const manifest = JSON.parse((await readStoredFile(manifestPath)).toString('utf8')) as Checkpoint;
        if (manifest.id !== id || manifest.version !== 1 || !Number.isFinite(Date.parse(manifest.createdAt)) || !Array.isArray(manifest.assets)) continue;
        await regularFile(join(path, 'ada.sqlite'));
        const databaseBytes = (await lstat(join(path, 'ada.sqlite'))).size;
        if (databaseBytes !== manifest.database?.bytes) continue;
        let bytes = databaseBytes;
        for (const asset of manifest.assets) {
          if (!/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('Invalid checkpoint asset identity.');
          const file = join(path, 'assets', asset.hash); await regularFile(file);
          const size = (await lstat(file)).size;
          const contents = await openStoredFile(file, false);
          try { if ((await contents.stat()).size !== asset.bytes) throw new Error('Invalid checkpoint asset size.'); }
          finally { await contents.close(); }
          bytes += size;
        }
        points.push({ id, createdAt: manifest.createdAt, bytes, pinned: await this.pinned(id) });
      } catch (error) {
        // Missing manually removed copies and incomplete points are not usable retention candidates.
        if (error instanceof Error && error.message === 'storage_unavailable') throw error;
      }
    }
    return points.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  private async requireSpace() {
    const database = join(dirname(this.root), 'ada.sqlite');
    await regularFile(database);
    const bytes = checkpointDatabaseBytes(database);
    const points = await this.retentionPoints();
    const previous = points[0];
    let previousAssets = 0;
    if (previous) {
      const manifest = JSON.parse((await readStoredFile(join(this.root, previous.id, 'manifest.json'))).toString('utf8')) as Checkpoint;
      previousAssets = manifest.assets.reduce((sum, asset) => sum + asset.bytes, 0);
    }
    const space = await statfs(this.root);
    if (space.bavail * space.bsize < bytes + previousAssets + this.retention.minimumFreeBytes) throw new Error('Not enough disk space for a checkpoint and the storage reserve. Remove older recovery copies or free disk space before retrying.');
  }
  private async prune(newestId?: string, reserveNew = false, signal = noSignal) {
    let points = await this.retentionPoints();
    if (newestId && !points.some(point => point.id === newestId)) throw new Error('The replacement checkpoint is not usable.');
    const protectedIds = await protectedCheckpoints(dirname(this.root));
    const removals = checkpointRemovalCandidates(points, protectedIds, this.retention, reserveNew, newestId);
    if (!removals.length) return;
    // Verify one kept fallback, not every multi-gigabyte database. A fresh point
    // already passed complete verification before publication in this invocation.
    if (!newestId) {
      let fallback = false;
      for (const point of points.filter(point => !removals.includes(point.id)).sort((a, b) => a.bytes - b.bytes)) {
        try { await this.verify(point.id, signal); fallback = true; break; }
        catch { signal.throwIfAborted(); }
      }
      if (!fallback) return;
    }
    for (const id of removals) {
      signal.throwIfAborted();
      const path = resolve(this.root, id);
      if (!identity.test(id) || dirname(path) !== this.root) throw new Error('Invalid checkpoint removal path.');
      try {
        if ((await lstat(path)).isSymbolicLink()) throw new Error('Checkpoint removal cannot follow a link.');
        await rm(path, { recursive: true });
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  }
}
