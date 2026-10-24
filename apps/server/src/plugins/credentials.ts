import { join, resolve } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import type { PluginManifest } from '../../../../packages/protocol/src/plugins.ts';
import { protect } from '../../../../packages/security/src/dpapi.ts';
import type { Protection } from '../../../../packages/security/src/protected-json.ts';
import { canonical, digest, localId } from '../../../../packages/plugins/src/identity.ts';
import { atomicJson, optionalJson, withFileLock } from '../../../../packages/plugins/src/files.ts';

type CredentialRecord = { format: 1; revision: number; disconnected: boolean; migrated: boolean; legacyDigest?: string; encrypted?: string };
export type CredentialValue = { revision: number; value?: unknown; disconnected: boolean };
/** The receipt and tombstone share the encrypted-slot transaction, so retained legacy tokens cannot reappear after disconnect. */
export class PluginCredentials {
  private root: string;
  constructor(private readonly directory: string, private readonly protection: Protection = protect, private readonly namespace: 'plugins' | 'desktop-plugins' = 'plugins') { this.root = resolve(directory, namespace, 'credentials'); }
  private path(manifest: PluginManifest, slot: string) { if (!localId(slot) || !manifest.credentials?.some(item => item.slot === slot)) throw new Error('Plugin credential slot is undeclared.'); return join(this.root, digest(manifest.id), slot + '.json'); }
  private async load(manifest: PluginManifest, slot: string): Promise<CredentialRecord> {
    const path = this.path(manifest, slot), existing = await optionalJson<CredentialRecord>(path);
    if (existing) { if (existing.format !== 1 || !Number.isSafeInteger(existing.revision) || typeof existing.disconnected !== 'boolean' || typeof existing.migrated !== 'boolean') throw new Error('Invalid protected plugin credential receipt.'); return existing; }
    const declaration = manifest.credentials!.find(item => item.slot === slot)!, record: CredentialRecord = { format: 1, revision: 0, disconnected: false, migrated: true };
    if (this.namespace === 'plugins' && declaration.disabledFile && await lstat(join(this.directory, declaration.disabledFile)).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) record.disconnected = true;
    if (this.namespace === 'plugins' && !record.disconnected && declaration.legacyFile) {
      try {
        const path = join(this.directory, declaration.legacyFile), stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1_000_000) throw new Error('Invalid legacy credential file.');
        const bytes = await readFile(path), value = JSON.parse((await this.protection('unprotect', bytes)).toString('utf8')) as unknown;
        const plain = Buffer.from(canonical(value)), encrypted = await this.protection('protect', plain);
        if (!(await this.protection('unprotect', encrypted)).equals(plain)) throw new Error('Plugin credential migration verification failed.');
        record.encrypted = encrypted.toString('base64'); record.revision = 1; record.legacyDigest = digest(bytes);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Legacy plugin credentials could not be migrated.'); }
    }
    await atomicJson(path, record); return record;
  }
  async read(manifest: PluginManifest, slot: string): Promise<CredentialValue> {
    const path = this.path(manifest, slot);
    return withFileLock(path + '.lock', async () => {
      const record = await this.load(manifest, slot);
      return { revision: record.revision, disconnected: record.disconnected, ...(!record.disconnected && record.encrypted ? { value: JSON.parse((await this.protection('unprotect', Buffer.from(record.encrypted, 'base64'))).toString()) as unknown } : {}) };
    });
  }
  async write(manifest: PluginManifest, slot: string, value: unknown, expectedRevision: number, authorize: () => Promise<void> = async () => {}): Promise<CredentialValue> {
    const path = this.path(manifest, slot);
    return withFileLock(path + '.lock', async () => {
      const prior = await this.load(manifest, slot); if (prior.revision !== expectedRevision) throw new Error('Plugin credentials changed. Refresh before saving.');
      const bytes = Buffer.from(canonical(value)); if (bytes.length > 1_000_000) throw new Error('Plugin credentials exceed their byte limit.');
      const encrypted = await this.protection('protect', bytes); if (!(await this.protection('unprotect', encrypted)).equals(bytes)) throw new Error('Credential protection verification failed.');
      await authorize();
      const next: CredentialRecord = { ...prior, revision: prior.revision + 1, disconnected: false, migrated: true, encrypted: encrypted.toString('base64') }; await atomicJson(path, next);
      return { revision: next.revision, disconnected: false };
    });
  }
  async disconnect(manifest: PluginManifest, slot: string, expectedRevision?: number): Promise<CredentialValue> {
    const path = this.path(manifest, slot);
    return withFileLock(path + '.lock', async () => {
      const prior = await this.load(manifest, slot); if (expectedRevision !== undefined && prior.revision !== expectedRevision) throw new Error('Plugin credentials changed. Refresh before disconnecting.');
      const next: CredentialRecord = { format: 1, revision: prior.revision + 1, disconnected: true, migrated: true, ...(prior.legacyDigest ? { legacyDigest: prior.legacyDigest } : {}) }; await atomicJson(path, next);
      return { revision: next.revision, disconnected: true };
    });
  }
}
