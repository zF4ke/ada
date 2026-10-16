import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { dataKeyName, forgetDataKey } from '../../../../packages/security/src/data-key.ts';
import { openStoredFile, writeStoredChunks } from '../../../../packages/security/src/files.ts';
import { saveProtectedJson } from '../../../../packages/security/src/protected-json.ts';
import { unwrapRecoveryKey } from '../../../../packages/security/src/recovery.ts';
import { protectDataDirectory } from './data-directory.ts';

const maximumManifestBytes = 32 * 1024 * 1024, maximumEntries = 250_000;
type Entry = { path: string; file: string; hash: string; bytes: number };
type Manifest = { version: 1; files: Entry[] };
const invalid = () => new Error('The encrypted home transfer is invalid or damaged.');
const fileName = (index: number) => String(index).padStart(8, '0');

function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && path.length < 32_000 && !/[\\:\0<>"|?*\x01-\x1f]/.test(path) &&
    path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[. ]$/.test(part) && part.toLowerCase() !== dataKeyName && !part.toLowerCase().endsWith('.dpapi') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
function contained(root: string, path: string) {
  const local = relative(root, path); return local === '' || local !== '..' && !local.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && !isAbsolute(local);
}
async function directory(path: string) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) throw invalid();
}
async function regular(path: string) {
  const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink()) throw invalid(); return stat;
}
async function inventory(root: string): Promise<string[]> {
  await directory(root);
  const files: string[] = [];
  const visit = async (local: string) => {
    const path = join(root, local), stat = await lstat(path);
    if (stat.isSymbolicLink()) throw invalid();
    if (stat.isDirectory()) for (const name of (await readdir(path)).sort()) await visit(local ? `${local}/${name}` : name);
    else if (stat.isFile()) { if (files.length >= maximumEntries + 2) throw invalid(); files.push(local); }
    else throw invalid();
  };
  await visit(''); return files;
}
function parseManifest(bytes: Buffer): Manifest {
  let value: Manifest;
  try { value = JSON.parse(bytes.toString('utf8')) as Manifest; } catch { throw invalid(); }
  if (!value || value.version !== 1 || !Array.isArray(value.files) || value.files.length > maximumEntries) throw invalid();
  const names = new Set<string>();
  for (const [index, entry] of value.files.entries()) {
    if (!entry || !validPath(entry.path) || entry.file !== fileName(index) || !/^[a-f0-9]{64}$/.test(entry.hash) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || names.has(entry.path.toLowerCase())) throw invalid();
    names.add(entry.path.toLowerCase());
  }
  // A file cannot also be an ancestor directory of another file.
  for (const path of names) {
    const parts = path.split('/'); parts.pop();
    while (parts.length) { if (names.has(parts.join('/'))) throw invalid(); parts.pop(); }
  }
  return value;
}
async function recoveryRecord(bundle: string) {
  const path = join(bundle, 'protection.json'), stat = await regular(path);
  if (stat.size > 8192) throw invalid();
  let value: { version: number; recovery: string };
  try { value = JSON.parse((await readFile(path)).toString('utf8')); } catch { throw invalid(); }
  if (!value || value.version !== 1 || typeof value.recovery !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.recovery)) throw invalid();
  const bytes = Buffer.from(value.recovery, 'base64');
  if (!bytes.length || bytes.length > 4096 || bytes.toString('base64') !== value.recovery) throw invalid();
  return bytes;
}

/** An outer encrypted copy preserves the source transfer's bytes, including its encrypted databases and assets. */
export async function sealHomeTransfer(inputDirectory: string, outputDirectory: string, key: Buffer, recovery: Buffer): Promise<void> {
  if (key.length !== 32 || !recovery.length || recovery.length > 4096) throw invalid();
  const input = resolve(inputDirectory), output = resolve(outputDirectory);
  if (contained(input, output) || contained(output, input)) throw new Error('Save the encrypted transfer outside its source folder.');
  const paths = await inventory(input);
  if (paths.length > maximumEntries || paths.some(path => !validPath(path)) || new Set(paths.map(path => path.toLowerCase())).size !== paths.length) throw invalid();
  // Bound the inventory before creating output or processing large source files.
  if (Buffer.byteLength(JSON.stringify(paths)) + paths.length * 180 > maximumManifestBytes) throw invalid();
  await mkdir(output);
  try {
    await mkdir(join(output, 'files'));
    const files: Entry[] = [];
    for (const [index, path] of paths.entries()) {
      const source = join(input, path), before = await regular(source), hash = createHash('sha256');
      const file = await open(source, 'r');
      try {
        const opened = await file.stat();
        if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs) throw invalid();
        const chunks = async function* () {
          let position = 0;
          while (position < before.size) {
            const bytes = Buffer.alloc(Math.min(64 * 1024, before.size - position));
            const result = await file.read(bytes, 0, bytes.length, position);
            if (!result.bytesRead) throw invalid();
            const part = bytes.subarray(0, result.bytesRead); position += result.bytesRead; hash.update(part); yield part;
          }
        };
        await writeStoredChunks(join(output, 'files', fileName(index)), before.size, chunks(), undefined, key);
        const after = await regular(source);
        if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw invalid();
        files.push({ path, file: fileName(index), hash: hash.digest('hex'), bytes: before.size });
      } finally { await file.close(); }
    }
    const manifest = Buffer.from(JSON.stringify({ version: 1, files } satisfies Manifest));
    if (manifest.length > maximumManifestBytes) throw invalid();
    await writeStoredChunks(join(output, 'manifest.enc'), manifest.length, (async function* () { yield manifest; })(), undefined, key);
    await writeFile(join(output, 'protection.json'), JSON.stringify({ version: 1, recovery: recovery.toString('base64') }), { flag: 'wx', mode: 0o600 });
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
}

export async function isEncryptedHomeTransfer(bundle: string): Promise<boolean> {
  try { await lstat(join(bundle, 'protection.json')); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

async function authenticatedChunks(path: string, key: Buffer, use: (bytes: Buffer) => Promise<void>) {
  const before = await regular(path), reader = await openStoredFile(path, false, key);
  try {
    const stat = await reader.stat(); let position = 0;
    while (position < stat.size) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, stat.size - position));
      try {
        const { bytesRead } = await reader.read(buffer, 0, buffer.length, position);
        if (!bytesRead) throw invalid(); position += bytesRead; await use(buffer.subarray(0, bytesRead));
      } finally { buffer.fill(0); }
    }
    const after = await regular(path);
    if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw invalid();
    return stat.size;
  } finally { await reader.close(); }
}
async function readManifest(bundle: string, key: Buffer) {
  const path = join(bundle, 'manifest.enc'), reader = await openStoredFile(path, false, key);
  try {
    const stat = await reader.stat(); if (stat.size > maximumManifestBytes) throw invalid();
    const bytes = Buffer.alloc(stat.size); let position = 0;
    try {
      while (position < bytes.length) { const result = await reader.read(bytes, position, bytes.length - position, position); if (!result.bytesRead) throw invalid(); position += result.bytesRead; }
      return parseManifest(bytes);
    } finally { bytes.fill(0); }
  } finally { await reader.close(); }
}
async function checkFile(bundle: string, entry: Entry, key: Buffer, use: (bytes: Buffer) => Promise<void> = async () => {}) {
  const hash = createHash('sha256');
  const size = await authenticatedChunks(join(bundle, 'files', entry.file), key, async bytes => { hash.update(bytes); await use(bytes); });
  if (size !== entry.bytes || hash.digest('hex') !== entry.hash) throw invalid();
}

/** Verify the entire archive before extracting into a private directory, which is removed after the caller finishes. */
export async function withUnlockedHomeTransfer<T>(bundle: string, password: unknown, use: (directory: string, key: Buffer, recoveryHash: string) => Promise<T>): Promise<T> {
  bundle = resolve(bundle); await directory(bundle);
  const recovery = await recoveryRecord(bundle), key = await unwrapRecoveryKey(recovery, password);
  let temporary: string | undefined;
  try {
    const actual = await inventory(bundle), manifest = await readManifest(bundle, key);
    const expected = new Set(['protection.json', 'manifest.enc', ...manifest.files.map(entry => `files/${entry.file}`)]);
    if (actual.length !== expected.size || actual.some(path => !expected.has(path))) throw invalid();
    // A damaged later file must not leave an earlier plaintext file behind, even temporarily.
    for (const entry of manifest.files) await checkFile(bundle, entry, key);
    temporary = await mkdtemp(join(tmpdir(), 'Ada home unlock ')); await protectDataDirectory(temporary);
    await saveProtectedJson(join(temporary, dataKeyName), { version: 1, key: key.toString('hex') }); forgetDataKey(temporary);
    const payload = join(temporary, 'payload'); await mkdir(payload);
    for (const entry of manifest.files) {
      const target = join(payload, entry.path); await mkdir(dirname(target), { recursive: true });
      const output = await open(target, 'wx', 0o600);
      try { await checkFile(bundle, entry, key, async bytes => { await output.writeFile(bytes); }); await output.sync(); }
      finally { await output.close(); }
    }
    const callbackKey = Buffer.from(key);
    try { return await use(payload, callbackKey, createHash('sha256').update(recovery).digest('hex')); }
    finally { callbackKey.fill(0); }
  } finally {
    key.fill(0);
    if (temporary) { forgetDataKey(temporary); await rm(temporary, { recursive: true, force: true }); }
  }
}
