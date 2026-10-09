import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { WorkspaceFiles, FileReference } from './files.ts';
import { filePatchPolicy, parseFilePatch, patchedText } from './file-patch-parser.ts';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Mutation = { name: string; path: string; before: Buffer | null; after: Buffer | null; staged?: string; backup?: string; published?: boolean };
export class PatchRecoveryError extends Error {
  constructor() { super('Patch publication was interrupted and rollback could not be verified. Inspect affected files and retained .ada-patch backups before retrying.'); }
}

async function snapshot(path: string): Promise<Buffer | null> {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > filePatchPolicy.maximumTextBytes) throw new Error('Patch only regular workspace files within the text file size limit.');
  const bytes = await readFile(path), after = await lstat(path);
  if (bytes.length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('The file changed while preparing the patch.');
  return bytes;
}
const same = (a: Buffer | null, b: Buffer | null) => a === null ? b === null : b !== null && hash(a) === hash(b);

export async function applyWorkspacePatch(files: WorkspaceFiles, patchText: string, signal: AbortSignal,
  expectedHashes: Record<string, string | null> = {}, authorize: () => Promise<boolean> = async () => true) {
  signal.throwIfAborted();
  const patches = parseFilePatch(patchText), mutations: Mutation[] = [], identities = new Set<string>();
  const add = async (name: string, after: Buffer | null, requireExists: boolean) => {
    const path = await files.path(name), key = path.toLowerCase();
    if (identities.has(key)) throw new Error('Each patch path must appear only once, including move destinations.');
    identities.add(key);
    const before = await snapshot(path);
    if (requireExists !== (before !== null)) throw new Error(requireExists ? 'A patch source file does not exist.' : 'A patch destination already exists.');
    if (Object.hasOwn(expectedHashes, name) && (before ? hash(before) : null) !== expectedHashes[name]) throw new Error('The file changed since its observed hash. Read it before retrying.');
    const mutation = { name, path, before, after }; mutations.push(mutation); return mutation;
  };
  for (const patch of patches) {
    signal.throwIfAborted();
    if (patch.kind === 'add') { await add(patch.path, Buffer.from(patch.text), false); continue; }
    const source = await add(patch.path, null, true);
    if (patch.kind === 'delete') continue;
    const original = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(source.before!);
    const updated = Buffer.from(patchedText(original, patch.chunks));
    if (updated.length > filePatchPolicy.maximumTextBytes) throw new Error('The patched file exceeds the text file size limit.');
    if (patch.moveTo) await add(patch.moveTo, updated, false); else source.after = updated;
  }
  if (Object.keys(expectedHashes).some(name => !mutations.some(mutation => mutation.name === name))) throw new Error('expectedHashes contains a path outside this patch.');
  if (mutations.some(a => mutations.some(b => a !== b && b.path.toLowerCase().startsWith(a.path.toLowerCase() + sep)))) throw new Error('Patch file paths cannot overlap as a file and its child.');
  const receipts: FileReference[] = mutations.filter(item => item.after !== null).map(item => ({ path: item.name, hash: hash(item.after!), bytes: item.after!.length }));
  let committed = false;
  const retainedTemporaryFiles: string[] = [];
  try {
    for (const mutation of mutations) {
      signal.throwIfAborted();
      if (!mutation.after) continue;
      await files.path(mutation.name);
      await mkdir(dirname(mutation.path), { recursive: true });
      await files.path(mutation.name);
      mutation.staged = join(dirname(mutation.path), `.ada-patch-${randomUUID()}.tmp`);
      const staged = await open(mutation.staged, 'wx');
      try { await staged.writeFile(mutation.after); await staged.sync(); } finally { await staged.close(); }
    }
    for (const mutation of mutations) {
      await files.path(mutation.name); // Recheck links and aliases after staging.
      if (!same(await snapshot(mutation.path), mutation.before)) throw new Error('The file changed while staging the patch.');
    }
    for (const mutation of mutations) {
      signal.throwIfAborted(); if (!await authorize()) throw new Error('Stopped before patch publication.');
      signal.throwIfAborted();
      await files.path(mutation.name);
      if (!same(await snapshot(mutation.path), mutation.before)) throw new Error('The file changed before patch publication.');
      if (mutation.before) {
        const backup = join(dirname(mutation.path), `.ada-patch-${randomUUID()}.backup`);
        await rename(mutation.path, backup); mutation.backup = backup;
        if (!same(await snapshot(mutation.backup), mutation.before)) throw new Error('The file changed during patch publication.');
      }
      if (mutation.after) { await link(mutation.staged!, mutation.path); mutation.published = true; }
    }
    signal.throwIfAborted();
    for (const mutation of mutations) if (!same(await snapshot(mutation.path), mutation.after)) throw new Error('Patch verification failed after publication.');
    committed = true;
  } catch (error) {
    let recovered = true;
    for (const mutation of [...mutations].reverse()) {
      try {
        if (mutation.published) {
          if (!same(await snapshot(mutation.path), mutation.after)) { recovered = false; continue; }
          await unlink(mutation.path);
        }
        if (mutation.backup) { await link(mutation.backup, mutation.path); await unlink(mutation.backup); mutation.backup = undefined; }
      } catch { recovered = false; }
    }
    if (!recovered) throw new PatchRecoveryError();
    throw error;
  } finally {
    for (const mutation of mutations) {
      for (const path of [mutation.staged, committed ? mutation.backup : undefined]) {
        if (path) await unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') retainedTemporaryFiles.push(relative(files.root, path)); });
      }
    }
  }
  return { files: receipts, deleted: mutations.filter(item => item.after === null).map(item => ({ path: item.name, previousHash: hash(item.before!) })),
    moved: patches.filter(item => item.kind === 'update' && item.moveTo).map(item => ({ from: item.path, to: item.kind === 'update' ? item.moveTo : undefined })), retainedTemporaryFiles };
}
