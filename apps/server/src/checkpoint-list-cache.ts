import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Checkpoint } from '../../../packages/protocol/src/recovery.ts';
import { readStoredFile, writeStoredFile } from '../../../packages/security/src/files.ts';

type Receipt = { stamp: string; checkpoint: Checkpoint };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Listing receipts avoid repeated hashing. Restore always performs full verification. */
export class CheckpointListCache {
  private readonly receipts = new Map<string, Receipt>();
  private readonly pending = new Map<string, Promise<Checkpoint>>();
  private loaded?: Promise<void>;
  private writes: Promise<void> = Promise.resolve();
  constructor(private readonly root: string) {}
  private load() {
    return this.loaded ??= (async () => {
      try {
        const value = JSON.parse((await readStoredFile(join(this.root, 'verified-list.json'))).toString('utf8'));
        if (value.version !== 1 || !Array.isArray(value.receipts)) return;
        for (const item of value.receipts.slice(0, 1000)) if (typeof item?.stamp === 'string' && uuid.test(item?.checkpoint?.id) && Array.isArray(item.checkpoint.assets) && item.checkpoint.assets.every((asset: { hash?: string }) => /^[a-f0-9]{64}$/.test(asset.hash ?? ''))) this.receipts.set(item.checkpoint.id, item);
      } catch { /* A missing or invalid receipt requires full verification. */ }
    })();
  }
  private async stamp(checkpoint: Checkpoint) {
    const root = join(this.root, checkpoint.id), values: unknown[] = [];
    for (const name of ['', 'assets']) {
      const info = await lstat(join(root, name));
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Checkpoint directory changed.');
      values.push([info.dev, info.ino]);
    }
    for (const name of ['manifest.json', 'ada.sqlite', ...checkpoint.assets.map(asset => {
      if (!/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('Invalid checkpoint asset.');
      return join('assets', asset.hash);
    })]) {
      const info = await lstat(join(root, name));
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('Checkpoint file changed.');
      values.push([name, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.birthtimeMs]);
    }
    return createHash('sha256').update(JSON.stringify(values)).digest('hex');
  }
  async read(id: string, verify: () => Promise<Checkpoint>) {
    await this.load();
    const existing = this.pending.get(id); if (existing) return structuredClone(await existing);
    const request = (async () => {
      const prior = this.receipts.get(id);
      if (prior && await this.stamp(prior.checkpoint).catch(() => '') === prior.stamp) return prior.checkpoint;
      const manifest = JSON.parse((await readStoredFile(join(this.root, id, 'manifest.json'))).toString('utf8')) as Checkpoint;
      if (manifest.id !== id || !Array.isArray(manifest.assets)) throw new Error('Invalid checkpoint manifest.');
      const before = await this.stamp(manifest), checkpoint = await verify(), after = await this.stamp(checkpoint);
      if (before !== after || JSON.stringify(manifest) !== JSON.stringify(checkpoint)) throw new Error('Checkpoint changed during verification.');
      this.receipts.set(id, { stamp: after, checkpoint });
      this.writes = this.writes.catch(() => {}).then(() => writeStoredFile(join(this.root, 'verified-list.json'), Buffer.from(JSON.stringify({ version: 1, receipts: [...this.receipts.values()].slice(-1000) }))));
      await this.writes.catch(() => {});
      return checkpoint;
    })();
    this.pending.set(id, request);
    try { return structuredClone(await request); } finally { this.pending.delete(id); }
  }
}
