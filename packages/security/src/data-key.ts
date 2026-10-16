import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { link, mkdir, open, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { protect, protectSync } from './dpapi.ts';

const cached = new Map<string, Buffer>();
export const dataKeyName = 'data-key.json';

export function dataKeyFor(path: string): Buffer | undefined {
  if (path === ':memory:' || !path) return;
  let directory = dirname(resolve(path));
  while (true) {
    const protectedPath = join(directory, `${dataKeyName}.dpapi`);
    const existing = cached.get(protectedPath);
    if (existing) return Buffer.from(existing);
    if (existsSync(protectedPath)) {
      if (process.platform !== 'win32') throw new Error('Windows data protection is unavailable.');
      try {
        const value = JSON.parse(protectSync('unprotect', readFileSync(protectedPath)).toString()) as { version: number; key: string };
        if (value.version !== 1 || typeof value.key !== 'string' || !/^[a-f0-9]{64}$/.test(value.key)) throw new Error('Invalid data key.');
        const key = Buffer.from(value.key, 'hex'); cached.set(protectedPath, key); return Buffer.from(key);
      } catch { throw new Error('Ada could not unlock its data key. Use master-password recovery; the existing data was preserved.'); }
    }
    const statePath = join(directory, 'data-protection.json');
    if (existsSync(statePath)) {
      let state: { phase?: string };
      try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch { throw new Error('The data protection state is invalid. Existing data was preserved.'); }
      if (state.phase !== 'pending') throw new Error('Ada needs its data key. Use master-password recovery; existing data was preserved.');
    }
    // Task workspaces and source checkouts are ordinary files, outside retained-data encryption.
    // A disposable store inside either can still opt in with its own nearest key.
    if (['workspaces', 'development'].includes(basename(directory).toLowerCase())) return;
    const parent = dirname(directory); if (parent === directory) return; directory = parent;
  }
}

export async function createDataKey(directory: string) {
  const path = join(directory, dataKeyName), protectedPath = `${path}.dpapi`;
  if (existsSync(protectedPath)) return dataKeyFor(join(directory, 'ada.sqlite'))!;
  const key = randomBytes(32);
  const bytes = Buffer.from(JSON.stringify({ version: 1, key: key.toString('hex') }));
  const encrypted = await protect('protect', bytes);
  if (!(await protect('unprotect', encrypted)).equals(bytes)) throw new Error('The data key could not be verified.');
  await mkdir(directory, { recursive: true });
  const temporary = `${protectedPath}.${randomBytes(8).toString('hex')}.staging`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(encrypted); await file.sync(); } finally { await file.close(); }
    // NTFS publishes the complete file without replacing another process's winning key.
    try { await link(temporary, protectedPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  } finally { key.fill(0); bytes.fill(0); await rm(temporary, { force: true }); }
  // Verify the committed file can actually be opened before any data migration.
  const value = await protect('unprotect', await readFile(protectedPath));
  const saved = JSON.parse(value.toString()) as { version: number; key: string };
  if (saved.version !== 1 || !/^[a-f0-9]{64}$/.test(saved.key)) throw new Error('The data key could not be verified.');
  const committed = Buffer.from(saved.key, 'hex'); cached.set(protectedPath, committed); return Buffer.from(committed);
}

export function forgetDataKey(directory: string) {
  const path = join(resolve(directory), `${dataKeyName}.dpapi`);
  cached.get(path)?.fill(0); cached.delete(path);
}
