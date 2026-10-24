import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DataSecurityState } from '../../../../packages/protocol/src/data-security.ts';
import { createDataKey, dataKeyFor, dataKeyName, forgetDataKey } from './data-key.ts';
import { saveProtectedJson } from './protected-json.ts';
import { openStoredFile, readStoredFile, writeStoredFile, writeStoredChunks } from '../../../../packages/security/src/files.ts';
import type { Checkpoint } from '../../../../packages/protocol/src/recovery.ts';
import { fileIdentity } from '../devices/files.ts';
import { saveRecoveryKey, unwrapRecoveryKey } from '../../../../packages/security/src/recovery.ts';
import { encryptDatabase, openDatabase, ordinaryDatabase } from './database.ts';
import { withProtectionLock, withDraftWriterLock } from './configuration-lock.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

type Marker = { version: 1; phase: 'pending' | 'migrating' | 'encrypted'; updatedAt: string; recoveryHash?: string };
const markerPath = (directory: string) => join(directory, 'data-protection.json');
export const recoveryPath = (directory: string) => join(directory, 'security', 'master-password.json');
async function exists(path: string) { try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return false; } }
async function marker(directory: string): Promise<Marker | null> {
  let text: string;
  try { text = await readFile(markerPath(directory), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  let value: Marker;
  try { value = JSON.parse(text); } catch { throw new Error('The data protection state is invalid. Existing data was preserved.'); }
  if (!value || value.version !== 1 || !['pending', 'migrating', 'encrypted'].includes(value.phase)) throw new Error('The data protection state is invalid. Existing data was preserved.');
  return value;
}
async function publishMarker(directory: string, phase: Marker['phase']) {
  const path = markerPath(directory), temporary = `${path}.${randomUUID()}.staging`;
  const recoveryHash = createHash('sha256').update(await readFile(recoveryPath(directory))).digest('hex');
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(JSON.stringify({ version: 1, phase, updatedAt: new Date().toISOString(), recoveryHash } satisfies Marker)); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export async function dataSecurityState(directory: string): Promise<DataSecurityState> {
  const value = await marker(directory), recoveryAvailable = await exists(recoveryPath(directory));
  if (!value) return { phase: 'legacy', recoveryAvailable };
  try {
    const root = await exists(join(directory, `${dataKeyName}.dpapi`));
    const key = root || value.phase !== 'pending' ? dataKeyFor(join(directory, 'ada.sqlite')) : dataKeyFor(join(directory, 'security', 'pending.sqlite'));
    if (!key) throw new Error('Missing data key.');
    key.fill(0);
  } catch { return { phase: 'needs-recovery', recoveryAvailable, error: 'Use your master password to unlock this PC. Existing data was preserved.' }; }
  return { phase: value.phase, recoveryAvailable };
}

export async function prepareDataProtection(directory: string, password: unknown, currentPassword?: unknown) {
  await mkdir(join(directory, 'security'), { recursive: true });
  return withProtectionLock(directory, () => prepare(directory, password, currentPassword));
}
async function prepare(directory: string, password: unknown, currentPassword?: unknown) {
  const state = await dataSecurityState(directory);
  if (state.phase === 'needs-recovery' || state.phase === 'migrating') throw new Error('Recover or finish data protection before changing the password.');
  const key = state.phase === 'encrypted' ? dataKeyFor(join(directory, 'ada.sqlite'))! : await createDataKey(join(directory, 'security'));
  try {
    if (state.recoveryAvailable) {
      const previous = await unwrapRecoveryKey(await readFile(recoveryPath(directory)), currentPassword || (state.phase !== 'encrypted' ? password : undefined));
      try { if (!previous.equals(key)) throw new Error('The recovery record does not match this PC.'); } finally { previous.fill(0); }
    }
    await saveRecoveryKey(recoveryPath(directory), key, password);
    await publishMarker(directory, state.phase === 'encrypted' ? 'encrypted' : 'pending');
  } finally { key.fill(0); }
  return dataSecurityState(directory);
}

export async function recoverDataProtection(directory: string, password: unknown) {
  return withProtectionLock(directory, () => recover(directory, password));
}
async function recover(directory: string, password: unknown) {
  const state = await marker(directory);
  if (!state) throw new Error('This PC has no data protection setup awaiting recovery.');
  const key = await unwrapRecoveryKey(await readFile(recoveryPath(directory)), password);
  try {
    const path = join(directory, 'ada.sqlite');
    if (await exists(path)) {
      const plaintext = ordinaryDatabase(path);
      if (plaintext && state.phase === 'encrypted') throw new Error('The encrypted database has unexpectedly changed. Existing data was preserved.');
      const db = openDatabase(path, { readonly: true, fileMustExist: true }, plaintext ? null : key);
      try { if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The recovered data key could not be verified.'); } finally { db.close(); }
    }
    // Client-only installations can hold an encrypted draft without a server database.
    for (const candidate of [join(directory, 'desktop', 'input.json'), join(directory, 'connection.json')]) {
      if (!await exists(candidate)) continue;
      const input = await openStoredFile(candidate, state.phase !== 'encrypted', key);
      try {
        const buffer = Buffer.alloc(64 * 1024); let position = 0;
        while (true) { const { bytesRead } = await input.read(buffer, 0, buffer.length, position); if (!bytesRead) break; position += bytesRead; }
        buffer.fill(0);
      } finally { await input.close(); }
    }
    if (state.phase !== 'encrypted') {
      await saveProtectedJson(join(directory, 'security', dataKeyName), { version: 1, key: key.toString('hex') });
      forgetDataKey(join(directory, 'security'));
    }
    await saveProtectedJson(join(directory, dataKeyName), { version: 1, key: key.toString('hex') });
    forgetDataKey(directory);
    const verified = dataKeyFor(join(directory, 'ada.sqlite'));
    try { if (!verified?.equals(key)) throw new Error('Windows could not retain the recovered data key.'); } finally { verified?.fill(0); }
  } finally { key.fill(0); }
  return dataSecurityState(directory);
}

async function protectExistingFile(path: string) {
  const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) throw new Error('Data encryption cannot follow a link.');
  const input = await openStoredFile(path), before = await input.stat(), temporary = `${path}.${randomUUID()}.encrypting`;
  const digest = createHash('sha256');
  try {
    const chunks = async function* () {
      let position = 0; const buffer = Buffer.alloc(64 * 1024);
      while (true) { const { bytesRead } = await input.read(buffer, 0, buffer.length, position); if (!bytesRead) break; const bytes = buffer.subarray(0, bytesRead); digest.update(bytes); position += bytesRead; yield bytes; }
    };
    await writeStoredChunks(temporary, before.size, chunks());
    const after = await input.stat(); if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('A file changed during encryption. Existing data was preserved.');
    const verified = await openStoredFile(temporary, false), actual = createHash('sha256');
    try { let position = 0; const buffer = Buffer.alloc(64 * 1024); while (true) { const { bytesRead } = await verified.read(buffer, 0, buffer.length, position); if (!bytesRead) break; actual.update(buffer.subarray(0, bytesRead)); position += bytesRead; } }
    finally { await verified.close(); }
    if (actual.digest('hex') !== digest.digest('hex')) throw new Error('The encrypted file failed verification.');
    await input.close(); await rename(temporary, path);
  } finally { await input.close(); await rm(temporary, { force: true }); }
}

async function replaceStoredJson(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.encrypting`;
  try { await writeStoredFile(temporary, Buffer.from(JSON.stringify(value))); await rename(temporary, path); }
  finally { await rm(temporary, { force: true }); }
}

async function protectCheckpoint(directory: string, key: Buffer) {
  const database = join(directory, 'ada.sqlite'), manifestPath = join(directory, 'manifest.json'), receipt = join(directory, 'protection-checkpoint.json');
  const preserveInvalid = async () => {
    for (const path of await files(directory)) {
      const file = await open(path, 'r'); const prefix = Buffer.alloc(8);
      try { await file.read(prefix, 0, 8, 0); } finally { await file.close(); }
      // Damaged encrypted artifacts remain evidence; they cannot become valid recovery points.
      if (!prefix.equals(Buffer.from('ADAFILE1'))) await protectExistingFile(path);
    }
  };
  if (!await exists(database) || !await exists(manifestPath)) {
    await preserveInvalid();
    return;
  }
  let original: Checkpoint;
  const resuming = await exists(receipt);
  try {
    original = JSON.parse((await readStoredFile(resuming ? receipt : manifestPath)).toString());
    if (!original || typeof original.database?.hash !== 'string' || !Number.isSafeInteger(original.database.bytes)) throw new Error('Invalid checkpoint metadata.');
  } catch { await preserveInvalid(); return; }
  if (!resuming) {
    const actual = await fileIdentity(database, new AbortController().signal);
    if (actual.hash !== original.database?.hash || actual.bytes !== original.database?.bytes) {
      // Keep an already-invalid recovery point invalid, while protecting its retained bytes.
      await preserveInvalid();
      return;
    }
    await replaceStoredJson(receipt, original);
  }
  encryptDatabase(database, key);
  for (const path of await files(join(directory, 'assets'))) await protectExistingFile(path);
  await replaceStoredJson(manifestPath, { ...original, database: await fileIdentity(database, new AbortController().signal) });
  await rm(receipt, { force: true });
}

async function files(directory: string): Promise<string[]> {
  if (!await exists(directory)) return [];
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Data encryption cannot follow a link.');
    if (entry.isDirectory()) result.push(...await files(path));
    else if (entry.isFile()) {
      if (/\.[a-f0-9-]{36}\.encrypting$/.test(entry.name)) { await rm(path); continue; }
      result.push(path);
    } else throw new Error('Data encryption requires regular files.');
  }
  return result;
}

/** The caller must hold Ada's coordinator ownership lock and stop the desktop writer. */
export async function activateDataProtection(directory: string, progress: (phase: string) => void = () => {}) {
  const state = await marker(directory);
  if (!state || state.phase === 'encrypted') { if (state) { const key = dataKeyFor(join(directory, 'ada.sqlite')); key?.fill(0); } return; }
  return withProtectionLock(directory, () => withDraftWriterLock(directory, () => activate(directory, progress)));
}
async function activate(directory: string, progress: (phase: string) => void) {
  const state = await marker(directory);
  if (!state || state.phase === 'encrypted') { if (state) dataKeyFor(join(directory, 'ada.sqlite')); return; }
  const desktopStatus = join(directory, 'desktop', 'runtime-status.json');
  if (await exists(desktopStatus)) {
    const desktop = JSON.parse(await readFile(desktopStatus, 'utf8')) as { pid?: number; observedAt?: string };
    if (Number.isInteger(desktop.pid) && desktop.pid! > 0 && desktop.pid !== process.pid) {
      let alive = true; try { process.kill(desktop.pid!, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; else throw error; }
      if (alive) {
        // PID reuse does not identify the desktop that wrote this status record.
        const result = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${desktop.pid}).StartTime.ToUniversalTime().ToString('o')`], { windowsHide: true, timeout: 10_000 });
        if (!desktop.observedAt || Date.parse(result.stdout.trim()) <= Date.parse(desktop.observedAt)) throw new Error("Close Ada's client before encrypting data. Its saved draft was preserved.");
      }
    }
  }
  const key = await exists(join(directory, `${dataKeyName}.dpapi`)) ? dataKeyFor(join(directory, 'ada.sqlite'))! : dataKeyFor(join(directory, 'security', 'pending.sqlite'));
  if (!key || !await exists(recoveryPath(directory))) throw new Error('Set and verify a master password before encrypting data.');
  try {
    if (state.recoveryHash && state.recoveryHash !== createHash('sha256').update(await readFile(recoveryPath(directory))).digest('hex')) throw new Error('The master-password recovery record changed. Existing data was preserved.');
    if (!await exists(join(directory, `${dataKeyName}.dpapi`))) { await saveProtectedJson(join(directory, dataKeyName), { version: 1, key: key.toString('hex') }); forgetDataKey(directory); }
    await publishMarker(directory, 'migrating');
    progress('Encrypting memory and task history');
    if (await exists(join(directory, 'ada.sqlite'))) encryptDatabase(join(directory, 'ada.sqlite'), key);
    const assets = await files(join(directory, 'assets'));
    for (const [index, path] of assets.entries()) { progress(`Encrypting attachment ${index + 1} of ${assets.length}`); await protectExistingFile(path); }
    progress('Encrypting local recovery copies');
    const checkpoints = join(directory, 'checkpoints');
    if (await exists(checkpoints)) for (const entry of await readdir(checkpoints, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Recovery storage cannot contain links.');
      await protectCheckpoint(join(checkpoints, entry.name), key);
    }
    for (const folder of [join(directory, 'self-changes'), join(directory, 'engine-releases', 'handoffs')]) {
      for (const path of await files(folder)) {
        if (path.endsWith('.sqlite')) encryptDatabase(path, key);
        else if (path.endsWith('-ready.json')) await protectExistingFile(path);
      }
    }
    const desktop = join(directory, 'desktop');
    if (await exists(desktop)) for (const entry of await readdir(desktop)) {
      if (entry === 'input.json' || entry.startsWith('input.json.')) await protectExistingFile(join(desktop, entry));
    }
    if (await exists(join(directory, 'connection.json'))) await protectExistingFile(join(directory, 'connection.json'));
    for (const namespace of ['plugins', 'desktop-plugins']) for (const category of ['state', 'owner-actions']) {
      for (const path of await files(join(directory, namespace, category))) if (!path.endsWith('.lock')) await protectExistingFile(path);
    }
    progress('Verifying data protection');
    await publishMarker(directory, 'encrypted');
    await rm(join(directory, 'security', `${dataKeyName}.dpapi`), { force: true }); forgetDataKey(join(directory, 'security'));
  } finally { key.fill(0); }
}
