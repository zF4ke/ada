import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, copyFile, readFile, writeFile, rm, readdir, lstat, open, mkdtemp, cp } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
export async function inventory(root) {
  const entries = [];
  async function visit(folder = '') {
    for (const name of (await readdir(join(root, folder))).sort()) {
      const path = join(folder, name), file = await lstat(join(root, path));
      if (file.isSymbolicLink()) throw new Error('Development bundles cannot contain links.');
      if (file.isDirectory()) await visit(path);
      else {
        const handle = await open(join(root, path), 'r'), hash = createHash('sha256');
        try { for await (const bytes of handle.createReadStream()) hash.update(bytes); }
        finally { await handle.close(); }
        entries.push({ path: path.replaceAll('\\', '/'), bytes: file.size, hash: hash.digest('hex') });
      }
    }
  }
  await visit(); return entries;
}

/** A shallow checkout keeps the exact commit without shipping the development repository's history. */
export async function bundleSource(repository, commit, destination, { allowDirty = false } = {}) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Source bundles require a Git commit.');
  const originalGit = async (...args) => (await run('git', ['-c', 'core.longpaths=true', ...args], { cwd: repository, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
  if (await originalGit('rev-parse', 'HEAD') !== commit) throw new Error('Bundle the current qualified source commit.');
  const dirty = Boolean(await originalGit('status', '--porcelain'));
  if (dirty && !allowDirty) throw new Error('Commit the source before bundling a shared release or qualified candidate.');
  const autocrlf = await originalGit('config', '--get', 'core.autocrlf').catch(() => 'false');
  if (!['true', 'false', 'input'].includes(autocrlf)) throw new Error('Unsupported source line-ending configuration.');
  const eol = await originalGit('config', '--get', 'core.eol').catch(() => 'native');
  if (!['lf', 'crlf', 'native'].includes(eol)) throw new Error('Unsupported source line-ending configuration.');
  const root = resolve(destination), temporary = `${root}.staging-${process.pid}`;
  await rm(temporary, { recursive: true, force: true }); await mkdir(temporary, { recursive: true });
  // Git's initial repository discovery precedes long-path configuration.
  // Construct it outside the nested candidate/release path, then stage files.
  const working = await mkdtemp(join(tmpdir(), 'Ada source bundle '));
  const checkout = join(working, 'checkout'); await mkdir(checkout);
  const git = async (...args) => (await run('git', ['-c', 'core.longpaths=true', ...args], { cwd: checkout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout;
  try {
    await git('init'); await git('config', 'core.longpaths', 'true'); await git('config', 'core.autocrlf', autocrlf); await git('config', 'core.eol', eol);
    await git('fetch', '--depth=1', '--no-tags', resolve(repository), commit);
    await git('checkout', '--detach', 'FETCH_HEAD');
    // File-based installation omits empty directories. Keep refs present so the
    // detached checkout remains a valid Git repository after installation.
    await git('update-ref', 'refs/ada/bundled-source', commit);
    const provenance={baselineCommit:process.env.ADA_COMPOSITION_BASELINE};
    const composition=await readFile(join(repository,'resources/plugin-composition.json'),'utf8').then(JSON.parse,error=>{if(error.code==='ENOENT')return null;throw error;});
    for(const [name,reference]of[['upstream-base',composition?.upstream?.commit],['evaluation-baseline',provenance?.baselineCommit]])if(reference&&reference!==commit){if(!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(reference))throw new Error('Invalid retained composition source commit.');await git('fetch','--depth=1','--no-tags',resolve(repository),reference);await git('update-ref','refs/ada/'+name,reference);}
    await rm(join(checkout, '.git', 'FETCH_HEAD'), { force: true });
    await rm(join(checkout, '.git', 'logs'), { recursive: true, force: true });
    // Retain the evaluated working bytes, including their original line endings.
    const names = (await run('git', ['-c', 'core.longpaths=true', 'ls-files', '-z'], { cwd: repository, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout.split('\0').filter(Boolean);
    for (const name of names) {
      if (name.startsWith('/') || name.split(/[\\/]/).includes('..')) throw new Error('Invalid tracked source path.');
      await mkdir(join(checkout, name, '..'), { recursive: true }); await copyFile(join(repository, name), join(checkout, name));
    }
    if (!dirty) {
      // Refresh copied LF/CRLF bytes against the new index without changing them.
      await git('add', '--renormalize', '--all');
      const expected = (await git('rev-parse', 'HEAD^{tree}')).trim();
      if ((await git('write-tree')).trim() !== expected || (await git('status', '--porcelain')).trim()) {
        throw new Error('The bundled checkout differs from its source commit.');
      }
    }
    const files = await inventory(checkout);
    await writeFile(join(working, 'source.json'), JSON.stringify({ version: 1, commit, dirty, files, bytes: files.reduce((sum, file) => sum + file.bytes, 0) }));
    await cp(working, temporary, { recursive: true });
    await rm(root, { recursive: true, force: true });
    const { rename } = await import('node:fs/promises'); await rename(temporary, root);
  } finally {
    if (dirname(resolve(working)) !== resolve(tmpdir()) || !basename(working).startsWith('Ada source bundle ')) throw new Error('Unexpected source bundle staging directory.');
    await rm(working, { recursive: true, force: true }); await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repository, commit, destination] = process.argv.slice(2);
  if (!repository || !commit || !destination) throw new Error('Usage: bundle-source.mjs repository commit destination');
  await bundleSource(repository, commit, destination);
}
