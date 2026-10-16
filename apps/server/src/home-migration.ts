import { supportsHomeStorageSchema } from '../../../packages/protocol/src/storage-schema.ts';
import type Database from 'better-sqlite3';
import { openDatabase, copyDatabase } from './security/database.ts';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ownershipName } from './self-change/engine-handoff.ts';
import { WorkStore } from './work/store.ts';
import { readInstallation, writeInstallation } from '../../desktop/src/installation.ts';
import { fileIdentity } from './devices/files.ts';
import { EngineState } from './self-change/engine-state.ts';
import { RuntimeReleases } from './self-change/releases.ts';
import { protectedStorageRequired } from '../../../packages/security/src/capability.ts';

type Entry = { path: string; hash: string; bytes: number };
export type HomeMigration = { version: 1; id: string; createdAt: string; sourceDirectory: string; sourceRepository?: string;
  files: Entry[]; schema: number; credentials: string[]; tasks: number; records: number; sourceCommit?: string };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const roots = ['assets', 'checkpoints', 'workspaces', 'self-changes', 'runtime-releases', 'engine-releases', 'development/checkout'];
const noSignal = new AbortController().signal;
const run = promisify(execFile);
async function present(path: string) { try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return false; } }
function contained(root: string, path: string) { const local = relative(root, path); return local !== '' && !local.startsWith('..') && !isAbsolute(local); }
function validPath(path: string) {
  return typeof path === 'string' && path.length < 32_000 && !path.includes('\\') && !path.includes(':') && !path.includes('\0') &&
    path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
function portable(path: string) { return path === 'ada.sqlite' || roots.some(root => path.startsWith(`${root}/`)); }
function omitted(path: string) {
  const sealed = /^(?:engine-releases|runtime-releases)\/[a-f0-9-]{36}\//i.test(path);
  return path.split('/').some(part => part.endsWith('.dpapi') || part === 'node_modules' && !sealed) ||
    /^engine-releases\/(?:desktop|manager)-/.test(path) ||
    /\.(?:tmp|staging|lock)$/.test(path);
}
async function directory(path: string) { const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Migration folders cannot be links.'); }
async function inventory(root: string, folders: string[], filter = true): Promise<string[]> {
  const paths: string[] = [];
  const visit = async (local: string) => {
    if (filter && omitted(local)) return;
    const stat = await lstat(join(root, local));
    if (stat.isSymbolicLink()) throw new Error(`Migration cannot follow a link: ${local}`);
    if (stat.isDirectory()) for (const name of (await readdir(join(root, local))).sort()) await visit(local ? `${local}/${name}` : name);
    else if (stat.isFile()) { if (!validPath(local)) throw new Error('An unsupported filename prevents migration.'); paths.push(local); }
    else throw new Error('Migration requires regular files.');
  };
  for (const folder of folders) if (await present(join(root, folder))) await visit(folder);
  return paths;
}
async function locked<T>(data: string, use: () => Promise<T>) {
  await directory(data);
  const locks: ReturnType<typeof createServer>[] = [];
  try {
    for (const kind of ['coordinator', 'handoff'] as const) {
      const name = await ownershipName(data, kind), guard = createServer(socket => socket.destroy());
      try { await new Promise<void>((accept, reject) => { guard.once('error', reject); guard.listen(name, accept); }); }
      catch { throw new Error('Stop Ada Server and finish any runtime switch before moving its data.'); }
      locks.push(guard);
    }
    return await use();
  } finally { for (const lock of locks.reverse()) await new Promise<void>(accept => lock.close(() => accept())); }
}
function database(path: string, readonly = true) {
  const db = openDatabase(path, { readonly, fileMustExist: true });
  try {
    vector.load(db); db.pragma('foreign_keys=ON');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok' || (db.pragma('foreign_key_check') as unknown[]).length) throw new Error('The migrated database failed integrity checks.');
    if (!supportsHomeStorageSchema(Number(db.pragma('user_version', { simple: true })))) throw new Error('Update both servers before moving this database.');
    return db;
  } catch (error) { db.close(); throw error; }
}
function counts(db: Database.Database) {
  return { tasks: (db.prepare('SELECT count(*) AS n FROM task').get() as { n: number }).n,
    records: (db.prepare('SELECT count(*) AS n FROM knowledge_record').get() as { n: number }).n };
}
async function publish(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`, file = await open(temporary, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(value)); await file.sync(); } finally { await file.close(); }
  try { await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
}
async function copy(root: string, paths: string[], target: string, prefix = '') {
  const files: Entry[] = [];
  for (const path of paths) {
    const before = await fileIdentity(join(root, path), noSignal), destination = join(target, prefix, path);
    await mkdir(dirname(destination), { recursive: true }); await copyFile(join(root, path), destination);
    const after = await fileIdentity(destination, noSignal);
    if (before.hash !== after.hash || before.bytes !== after.bytes) throw new Error('Migration content changed while being copied.');
    files.push({ path: prefix ? `${prefix}/${path}` : path, ...after });
  }
  return files;
}
async function sourceRepository(data: string) {
  const managed = join(data, 'development', 'checkout'); if (await present(join(managed, '.git'))) return undefined;
  const configured = await readFile(join(data, 'source-checkout.json'), 'utf8').then(text => JSON.parse(text.replace(/^\uFEFF/, '')) as { path?: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (!configured?.path) return undefined;
  const root = await realpath(configured.path); await directory(root); await directory(join(root, '.git'));
  return root;
}

/** An explicit offline move carries execution history. Ordinary sync never carries runnable work. */
export async function exportHomeServer(data: string, destination: string) {
  if (protectedStorageRequired(data)) throw new Error('Offline home transfers do not yet support encrypted storage. Use paired-device knowledge sync. No transfer was created.');
  data = await realpath(resolve(data)); destination = await realpath(resolve(destination)); await directory(destination);
  if (contained(data, destination) || data === destination) throw new Error("Save the transfer outside Ada's data folder.");
  return locked(data, async () => {
    if (!(await readInstallation(data)).serverPaused) throw new Error('Stop the server before exporting its home.');
    const previous = await readFile(join(data, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { version: number; direction: string; phase: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (previous && (previous.version !== 1 || previous.direction !== 'incoming' || previous.phase !== 'complete')) throw new Error('This server already has a home transfer. Cancel an exported move or finish an interrupted import before exporting again.');
    if ((await new EngineState(data).handoffs()).some(value => !['committed', 'failed'].includes(value.phase))) throw new Error('Finish or recover the pending runtime switch before moving this server.');
    if ((await new EngineState(data).status()).changes.some(value => value.status === 'pending')) throw new Error('Finish or cancel the queued engine switch before moving this server.');
    const modules = new RuntimeReleases(data);
    if ((await modules.switches()).some(value => !value.result) || (await modules.selection())?.provisional) throw new Error('Finish or recover the queued module switch before moving this server.');
    const id = randomUUID(), target = join(destination, `Ada-home-${id}`), staging = `${target}.staging`;
    await mkdir(staging);
    try {
      const db = database(join(data, 'ada.sqlite'));
      let summary: ReturnType<typeof counts>;
      let schema: number;
      try {
        if (db.prepare("SELECT 1 FROM input_handling WHERE status IN ('pending','interpreting') LIMIT 1").get()) throw new Error('Finish interpreting saved inputs before stopping and exporting this server. No queued request was moved or retried.');
        if (db.prepare("SELECT 1 FROM knowledge_deletion_job WHERE state='files_pending' LIMIT 1").get()) throw new Error('Finish local deletion cleanup before moving this server, so erased workspace copies cannot enter the transfer.');
        if (db.prepare("SELECT 1 FROM operation_attempt WHERE outcome IN ('pending','uncertain') OR released=0 LIMIT 1").get()) throw new Error('Resolve unfinished external effects before moving this server. No task was retried.');
        summary = counts(db); schema = Number(db.pragma('user_version', { simple: true })); copyDatabase(db, join(staging, 'ada.sqlite'));
      } finally { db.close(); }
      const snapshot = database(join(staging, 'ada.sqlite'), false);
      try { snapshot.pragma('journal_mode=DELETE'); } finally { snapshot.close(); }
      const files = await copy(data, await inventory(data, roots), staging);
      files.push({ path: 'ada.sqlite', ...await fileIdentity(join(staging, 'ada.sqlite'), noSignal) });
      const repository = await sourceRepository(data);
      let sourceCommit: string | undefined;
      if (repository) {
        const git = await present(join(data, 'development/toolchain/git/cmd/git.exe')) ? join(data, 'development/toolchain/git/cmd/git.exe') : 'git';
        const tracked = (await run(git, ['-C', repository, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout.split('\0').filter(Boolean);
        const gitFiles = (await inventory(repository, ['.git'])).filter(path => !path.endsWith('/index.lock'));
        if (tracked.some(path => !validPath(path) || omitted(path))) throw new Error('The source checkout contains unsupported paths.');
        files.push(...await copy(repository, [...new Set([...tracked, ...gitFiles])], staging, 'development/checkout'));
        sourceCommit = (await run(git, ['-C', repository, 'rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim();
      }
      const credentials: string[] = [];
      for (const name of ['openrouter', 'zen', 'serper']) if (await present(join(data, `${name}.key.dpapi`))) credentials.push(name);
      const manifest: HomeMigration = { version: 1, id, createdAt: new Date().toISOString(), sourceDirectory: data,
        ...(repository ? { sourceRepository: repository } : {}), ...(sourceCommit ? { sourceCommit } : {}), files: files.sort((a, b) => a.path.localeCompare(b.path)), schema, credentials, ...summary };
      await publish(join(staging, 'manifest.json'), manifest); await verifyHomeServer(staging);
      // This durable hold prevents the old host from restarting its migrated tasks.
      await publish(join(data, 'home-migration.json'), { version: 1, id, direction: 'outgoing', phase: 'exported', bundle: target, createdAt: manifest.createdAt });
      await rename(staging, target);
      return { bundle: target, tasks: manifest.tasks, records: manifest.records, credentials, message: 'Transfer saved. This server stays stopped until you cancel the move.' };
    } finally { await rm(staging, { recursive: true, force: true }); }
  });
}

export async function verifyHomeServer(bundle: string): Promise<HomeMigration> {
  bundle = await realpath(resolve(bundle)); await directory(bundle);
  const text = await readFile(join(bundle, 'manifest.json'), 'utf8'); if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw new Error('The transfer manifest is too large.');
  const value = JSON.parse(text) as HomeMigration;
  if (value.version !== 1 || !uuid.test(value.id) || typeof value.sourceDirectory !== 'string' || !isAbsolute(value.sourceDirectory) || !supportsHomeStorageSchema(value.schema) || !Array.isArray(value.files) || value.files.length > 250_000 ||
      !Number.isSafeInteger(value.tasks) || value.tasks < 0 || !Number.isSafeInteger(value.records) || value.records < 0 ||
      (value.sourceCommit !== undefined && (typeof value.sourceCommit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.sourceCommit))) ||
      !Array.isArray(value.credentials) || value.credentials.some(name => !['openrouter', 'zen', 'serper'].includes(name)) || !Number.isFinite(Date.parse(value.createdAt))) throw new Error('Invalid Ada home transfer.');
  if (value.sourceRepository !== undefined && (typeof value.sourceRepository !== 'string' || !isAbsolute(value.sourceRepository))) throw new Error('Invalid source checkout reference.');
  if (value.files.some(file => !file || !validPath(file.path) || !portable(file.path) || omitted(file.path) || !/^[a-f0-9]{64}$/.test(file.hash) || !Number.isSafeInteger(file.bytes) || file.bytes < 0)) throw new Error('Invalid transfer file.');
  const names = value.files.map(file => file.path.toLowerCase());
  const expected = new Set(names), entries = new Map(value.files.map(file => [file.path, file]));
  if (expected.size !== names.length || !expected.has('ada.sqlite')) throw new Error('The transfer contains duplicate or missing paths.');
  const actual = await inventory(bundle, [''], false);
  if (actual.length !== value.files.length + 1 || actual.some(path => path !== 'manifest.json' && !expected.has(path.toLowerCase()))) throw new Error('The transfer file inventory changed.');
  for (const file of value.files) {
    const actual = await fileIdentity(join(bundle, file.path), noSignal);
    if (actual.hash !== file.hash || actual.bytes !== file.bytes) throw new Error(`The transfer failed verification: ${file.path}`);
  }
  const db = database(join(bundle, 'ada.sqlite'));
  try {
    const actual = counts(db);
    if (Number(db.pragma('user_version', { simple: true })) !== value.schema || actual.tasks !== value.tasks || actual.records !== value.records) throw new Error('The transfer database does not match its manifest.');
    for (const row of db.prepare('SELECT hash,bytes FROM managed_asset WHERE hash IN (SELECT hash FROM knowledge_asset UNION SELECT asset_hash FROM source_import UNION SELECT json_extract(a.value,\'$.hash\') FROM knowledge_revision r,json_each(r.attributes_json,\'$.attachments\') a)').all() as { hash: string; bytes: number }[]) {
      const file = entries.get(`assets/${row.hash.slice(0, 2)}/${row.hash}`);
      if (!file || file.hash !== row.hash || file.bytes !== row.bytes) throw new Error('A referenced managed asset is missing from this transfer.');
    }
  } finally { db.close(); }
  return value;
}

function relocated(value: unknown, mappings: { from: string; to: string }[], field?: string): unknown {
  if (typeof value === 'string') {
    if (field && ['workspace', 'repository', 'node', 'server', 'desktop', 'path', 'cwd'].includes(field)) for (const map of mappings) if (isAbsolute(value) && (resolve(value).toLowerCase() === resolve(map.from).toLowerCase() || contained(map.from, value))) return resolve(map.to, relative(map.from, value));
    return value;
  }
  if (Array.isArray(value)) return value.map(item => relocated(item, mappings, field));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relocated(item, mappings, key)]));
  return value;
}
async function relocate(staging: string, data: string, manifest: HomeMigration) {
  const mappings = [{ from: manifest.sourceDirectory, to: data }, ...(manifest.sourceRepository ? [{ from: manifest.sourceRepository, to: join(data, 'development/checkout') }] : [])];
  const db = database(join(staging, 'ada.sqlite'), false);
  try {
    db.transaction(() => {
      for (const row of db.prepare('SELECT hash,path FROM managed_asset').all() as { hash: string; path: string }[]) db.prepare('UPDATE managed_asset SET path=? WHERE hash=?').run(join(data, 'assets', row.hash.slice(0, 2), row.hash), row.hash);
      for (const row of db.prepare('SELECT revision_id,attributes_json FROM knowledge_revision').all() as { revision_id: string; attributes_json: string }[]) {
        const value = JSON.parse(row.attributes_json) as { attachments?: { path: string; hash: string }[] };
        if (value.attachments) { for (const file of value.attachments) file.path = join(data, 'assets', file.hash.slice(0, 2), file.hash); db.prepare('UPDATE knowledge_revision SET attributes_json=? WHERE revision_id=?').run(JSON.stringify(value), row.revision_id); }
      }
      const work = new WorkStore(db, () => { throw new Error('Migration does not admit task operations.'); });
      for (const task of work.snapshot().tasks) if (task.intent === 'run' && !['completed', 'failed', 'stopped'].includes(task.status)) work.apply({ commandId: randomUUID(), taskId: task.id, kind: 'pause', revision: task.revision });
      // Await explicit owner resumption on the new machine, where credentials and file targets differ.
      db.prepare("UPDATE schedule SET status='paused',revision=revision+1,updated_at=? WHERE status='active'").run(new Date().toISOString());
    })();
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally { db.close(); }
  const metadata = (await inventory(staging, ['self-changes', 'engine-releases'])).filter(path => path.endsWith('/proposal.json') || path.endsWith('/criteria.json') || path === 'engine-releases/installed.json' || path === 'engine-releases/installed.json.recovery');
  for (const path of metadata) {
    const original = JSON.parse(await readFile(join(staging, path), 'utf8')) as unknown, next = relocated(original, mappings);
    if (path.endsWith('.recovery')) {
      const receipt = next as { value: unknown; hash: string }; receipt.hash = createHash('sha256').update(JSON.stringify(receipt.value)).digest('hex');
    }
    await writeFile(join(staging, path), JSON.stringify(next));
  }
  if (await present(join(staging, 'engine-releases/installed.json'))) {
    const installed = { node: join(data, 'app/resources/server/node.exe'), server: join(data, 'app/resources/server/main.cjs'), desktop: join(data, 'app/Ada.exe') };
    await writeFile(join(staging, 'engine-releases/installed.json'), JSON.stringify(installed));
    await writeFile(join(staging, 'engine-releases/installed.json.recovery'), JSON.stringify({ value: installed, hash: createHash('sha256').update(JSON.stringify(installed)).digest('hex') }));
  }
  // Worktree links are Git metadata, not owner evidence. Keep commits and branches, repair locations.
  for (const path of await inventory(staging, ['development/checkout/.git/worktrees', 'workspaces'])) if (path.endsWith('/.git') || /\/\.git\/worktrees\/[^/]+\/gitdir$/.test(`/${path}`)) {
    const text = await readFile(join(staging, path), 'utf8'); let next = text;
    for (const mapping of mappings) { next = next.replaceAll(mapping.from.replaceAll('\\', '/'), mapping.to.replaceAll('\\', '/')).replaceAll(mapping.from, mapping.to); }
    if (next !== text) {
      // Git marks worktree pointers hidden on Windows; opening an existing hidden file with w fails.
      const file = await open(join(staging, path), 'r+');
      try { await file.truncate(0); await file.writeFile(next); await file.sync(); } finally { await file.close(); }
    }
  }
  if (await present(join(staging, 'development/checkout/.git'))) await writeFile(join(staging, 'source-checkout.json'), JSON.stringify({ path: join(data, 'development/checkout') }));
}

export async function importHomeServer(data: string, bundle: string) {
  if (protectedStorageRequired(data)) throw new Error('Offline home imports do not yet support encrypted storage. Use paired-device knowledge sync. Existing data was preserved.');
  data = await realpath(resolve(data)); bundle = await realpath(resolve(bundle));
  if (data === bundle || contained(data, bundle) || contained(bundle, data)) throw new Error("Choose a transfer outside Ada's data folder.");
  return locked(data, async () => {
    const installation = await readInstallation(data);
    if (!installation.components.server || !installation.serverPaused) throw new Error('Install Ada Server and stop it before importing a home.');
    const manifest = await verifyHomeServer(bundle), seal = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
    const receipt = await readFile(join(data, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { id: string; direction: string; phase: string; seal: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (receipt && (receipt.direction !== 'incoming' || receipt.id !== manifest.id || receipt.seal !== seal)) throw new Error('This PC already has another home migration. Keep its data intact.');
    if (receipt?.phase === 'complete') return { bundle, tasks: manifest.tasks, records: manifest.records, credentials: manifest.credentials, message: 'This home was already imported. Current data was kept.' };
    if (!receipt && await present(join(data, 'ada.sqlite'))) {
      const db = database(join(data, 'ada.sqlite'));
      try { const actual = counts(db); if (actual.tasks || actual.records || db.prepare('SELECT 1 FROM input_command LIMIT 1').get() || db.prepare('SELECT 1 FROM knowledge_erasure LIMIT 1').get() || db.prepare('SELECT 1 FROM model_attempt LIMIT 1').get()) throw new Error('Import into a new server. Use knowledge sync to combine existing servers without replacing their tasks, model call history or deletion markers.'); } finally { db.close(); }
    }
    const staging = join(data, `home-import-${manifest.id}`);
    if (await present(staging)) { if (!receipt) throw new Error('An earlier import is retained for recovery. Inspect its migration receipt.'); await directory(staging); await rm(staging, { recursive: true }); }
    // Do not merge candidate/release directories into an unrelated installation.
    for (const root of roots) if (!receipt && await present(join(data, root))) {
      const files = await inventory(data, [root], false);
      const localInstallationOnly = root === 'engine-releases' && files.every(path => /^engine-releases\/(?:installed\.json(?:\.recovery)?|(?:desktop|manager)-(?:status|failed)\.json)$/.test(path));
      if (files.length && !localInstallationOnly) throw new Error('This server already has retained files or source history. Import into a new installation.');
    }
    await mkdir(staging);
    let publishing = false;
    try {
      const copied = await copy(bundle, manifest.files.map(file => file.path), staging);
      const expected = new Map(manifest.files.map(file => [file.path, file]));
      if (copied.some(file => file.hash !== expected.get(file.path)?.hash || file.bytes !== expected.get(file.path)?.bytes)) throw new Error('The transfer changed after verification. Nothing was imported.');
      await relocate(staging, data, manifest);
      await publish(join(data, 'home-migration.json'), { version: 1, id: manifest.id, direction: 'incoming', phase: 'publishing', seal, bundle, createdAt: new Date().toISOString() }); publishing = true;
      for (const root of roots) if (await present(join(staging, root))) { await rm(join(data, root), { recursive: true, force: true }); await mkdir(dirname(join(data, root)), { recursive: true }); await rename(join(staging, root), join(data, root)); }
      if (await present(join(staging, 'source-checkout.json'))) await rename(join(staging, 'source-checkout.json'), join(data, 'source-checkout.json'));
      for (const suffix of ['', '-wal', '-shm']) await rm(join(data, `ada.sqlite${suffix}`), { force: true });
      await rename(join(staging, 'ada.sqlite'), join(data, 'ada.sqlite'));
      await writeInstallation(data, { ...installation, serverPaused: true });
      await publish(join(data, 'home-migration.json'), { version: 1, id: manifest.id, direction: 'incoming', phase: 'complete', seal, bundle, sourceDirectory: manifest.sourceDirectory, createdAt: new Date().toISOString(), credentials: manifest.credentials });
      return { bundle, tasks: manifest.tasks, records: manifest.records, credentials: manifest.credentials, message: 'Home imported. Start the server, reconnect your models, and resume the tasks and schedules you want to continue.' };
    } finally { if (!publishing || (await readFile(join(data, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { phase: string })).phase === 'complete') await rm(staging, { recursive: true, force: true }); }
  });
}

export async function cancelHomeTransfer(data: string) {
  return locked(data, async () => {
    const path = join(data, 'home-migration.json'), value = JSON.parse(await readFile(path, 'utf8')) as { direction?: string; phase?: string };
    if (value.direction !== 'outgoing' || value.phase !== 'exported') throw new Error('Only an exported transfer can be cancelled. An interrupted import requires recovery.');
    await rm(path); return { message: 'Move cancelled. Delete any transferred copies before restarting this server.' };
  });
}
