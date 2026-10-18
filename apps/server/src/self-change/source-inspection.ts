import { createHash } from 'node:crypto';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { buildIdentity } from '../build-identity.ts';
import { runningSource } from './base.ts';

type FileIdentity = { path: string; bytes: number; hash: string };
type SourceBundle = { version: number; commit: string; dirty: boolean; bytes: number; files: FileIdentity[] };
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function verifiedSource(root: string, text: string, commit: string, signal: AbortSignal, report?: (completed: number, total: number) => void) {
  const manifest = JSON.parse(text) as SourceBundle;
  if (manifest.version !== 1 || manifest.dirty !== false || manifest.commit !== commit) throw new Error('The inspection source commit does not match the running release.');
  if (!Array.isArray(manifest.files) || manifest.files.length > 50_000 || new Set(manifest.files.map(file => file.path)).size !== manifest.files.length ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 0 || manifest.bytes > 1024 ** 3) throw new Error('Invalid source inspection inventory.');
  const paths = new Set<string>();
  report?.(0, manifest.bytes);
  const visit = async (folder: string) => {
    signal.throwIfAborted();
    const entry = await lstat(join(root, folder));
    if (entry.isSymbolicLink()) throw new Error('Source inspection cannot follow links.');
    if (entry.isDirectory()) for (const name of await readdir(join(root, folder))) await visit(join(folder, name));
    else if (entry.isFile()) paths.add(folder.replaceAll('\\', '/'));
    else throw new Error('Invalid source inspection file.');
  };
  await visit('');
  if (paths.size !== manifest.files.length) throw new Error('The inspection source inventory changed.');
  let total = 0;
  for (const file of manifest.files) {
    const path = resolve(root, file.path), local = relative(root, path);
    if (!local || local.startsWith('..') || isAbsolute(local) || !paths.has(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 ||
        file.bytes > manifest.bytes - total || !/^[a-f0-9]{64}$/.test(file.hash)) throw new Error('Invalid source inspection file identity.');
    const handle = await open(path, 'r'), hash = createHash('sha256'); let bytes = 0;
    try {
      const before = await handle.stat();
      if (before.size !== file.bytes) throw new Error(`The inspection source changed: ${file.path}`);
      for await (const chunk of handle.createReadStream({ autoClose: false })) { signal.throwIfAborted(); bytes += chunk.length; hash.update(chunk); }
      const after = await handle.stat();
      if (before.size !== bytes || after.size !== bytes || before.mtimeMs !== after.mtimeMs || bytes !== file.bytes || hash.digest('hex') !== file.hash) throw new Error(`The inspection source changed: ${file.path}`);
    } finally { await handle.close(); }
    total += bytes;
    report?.(total, manifest.bytes);
  }
  if (total !== manifest.bytes) throw new Error('The inspection source size changed.');
}

/** Keep source inspection on the running revision without moving the development branch. */
export async function sourceInspection(directory: string, repository: string, signal: AbortSignal, installedCommit = buildIdentity.commit) {
  signal.throwIfAborted();
  const current = await runningSource(directory);
  const commit = current.manifest?.sourceCommit ?? (current.manifest ? null : installedCommit ?? null);
  const fallback = { path: null, commit, sourceHash: current.base.sourceHash, repository,
    usage: 'The development branch may differ. Inspect the exact commit with git show <commit>:<path> and git ls-tree -r --name-only <commit>. Do not read development HEAD as the running source. Prepare the candidate before editing.' };
  if (!commit || !/^[a-f0-9]{40,64}$/.test(commit)) return fallback;
  const reference = current.base.runtime ?? current.base.engine;
  const folder = current.base.runtime ? 'runtime-releases' : 'engine-releases';
  const prefix = current.base.runtime ? 'development/source' : 'resources/development/source';
  const packageRoot = reference ? join(directory, folder, reference.id) : join(directory, 'app');
  const source = reference ? join(packageRoot, prefix) : join(packageRoot, 'resources/development/source');
  let seal: FileIdentity | undefined;
  if (reference) {
    const bytes = await readFile(join(packageRoot, 'release.json'));
    if (digest(bytes) !== reference.hash) throw new Error('The source release seal changed.');
    const release = JSON.parse(bytes.toString('utf8')) as { files?: FileIdentity[] };
    seal = release.files?.find(file => file.path === `${prefix}/source.json`);
    if (!seal) return fallback;
  }
  let text: string;
  try { text = await readFile(join(source, 'source.json'), 'utf8'); }
  catch (error) { if (!reference && (error as NodeJS.ErrnoException).code === 'ENOENT') return fallback; throw error; }
  if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('The inspection source manifest is too large.');
  if (seal && (seal.bytes !== Buffer.byteLength(text) || seal.hash !== digest(text))) throw new Error('The inspection source manifest seal changed.');
  const path = join(source, 'checkout'); await verifiedSource(path, text, commit, signal);
  return { path, commit, sourceHash: current.base.sourceHash, repository,
    usage: 'Inspect this verified running-source snapshot when designing the evaluator. Do not edit it. sourceCheckout remains the development repository for prepare_self_change; edit only the returned candidate.' };
}
