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
import { dataKeyFor, dataKeyName, forgetDataKey } from '../../../packages/security/src/data-key.ts';
import { unwrapRecoveryKey } from '../../../packages/security/src/recovery.ts';
import { openStoredFile, readStoredFile } from '../../../packages/security/src/files.ts';
import { saveProtectedJson } from '../../../packages/security/src/protected-json.ts';
import { dataSecurityState, recoveryPath } from './security/data-protection.ts';
import { withProtectionLock, withDraftWriterLock } from './security/configuration-lock.ts';
import { protectDataDirectory } from './security/data-directory.ts';
import { isEncryptedHomeTransfer, sealHomeTransfer, withUnlockedHomeTransfer } from './security/home-transfer.ts';
import { PluginPackages } from '../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../packages/plugins/src/state.ts';
import { canonical } from '../../../packages/plugins/src/identity.ts';

type Entry = { path: string; hash: string; bytes: number };
export type HomeMigration = { version: 1; id: string; createdAt: string; sourceDirectory: string; sourceRepository?: string;
  files: Entry[]; schema: number; credentials: string[]; tasks: number; records: number; sourceCommit?: string;
  protection?: { version: 1; recoveryHash: string } };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const roots = ['assets', 'checkpoints', 'workspaces', 'self-changes', 'runtime-releases', 'engine-releases', 'development/checkout','plugins','desktop-plugins','plugin-compositions'];
const noSignal = new AbortController().signal;
const run = promisify(execFile);
async function present(path: string) { try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return false; } }
function contained(root: string, path: string) { const local = relative(root, path); return local !== '' && !local.startsWith('..') && !isAbsolute(local); }
function validPath(path: string) {
  return typeof path === 'string' && path.length < 32_000 && !path.includes('\\') && !path.includes(':') && !path.includes('\0') &&
    path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
const protectedMetadata = ['data-protection.json', 'security/master-password.json'];
const portableSettings=['mcp.json','personal-source.json','desktop/theme.json'];
function portable(path: string) { return portableSettings.includes(path) || path === 'ada.sqlite' || protectedMetadata.includes(path) || /^desktop\/input\.json(?:\.[^/]+)?$/.test(path) || roots.some(root => path.startsWith(`${root}/`)); }
function omitted(path: string) {
  const sealed = /^(?:engine-releases|runtime-releases)\/[a-f0-9-]{36}\//i.test(path);
  return path.split('/').some(part => /\.dpapi(?:\.[^/]*)?$/.test(part) || part === 'node_modules' && !sealed) ||
    /^(?:plugins|desktop-plugins)\/(?:\.staging-[^/]+|.*\.[a-f0-9-]{36}\.next)(?:\/|$)/i.test(path) ||
    /^engine-releases\/(?:desktop|manager)-/.test(path) ||
    /\.(?:tmp|staging|lock)$/.test(path);
}
async function installationPluginsOnly(data:string,namespace:'plugins'|'desktop-plugins',files:string[]){
  if(files.some(path=>path!==`${namespace}/selection.json`&&!new RegExp(`^${namespace}/packages/[a-f0-9]{64}/`).test(path)))return false;
  const store=new PluginPackages(data,{namespace}),installed=await store.list(true);
  if(store.errors.length||installed.some(item=>item.receipt.origin.kind!=='bundled'||item.receipt.removedAt))return false;
  const state=await new PluginSelections(data,'0'.repeat(64),namespace).read();
  if(state.pending||state.previous||state.active.generation>1)return false;
  const defaults=namespace==='plugins'?installed.filter(item=>item.manifest.enabledByDefault).map(item=>({package:item.reference,enabled:true,grants:item.manifest.grants,grantRevision:1})):[];
  const sort=(items:typeof defaults)=>[...items].sort((a,b)=>a.package.id.localeCompare(b.package.id));
  return canonical(sort(state.active.packages))===canonical(sort(defaults));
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
    return await withProtectionLock(data, () => withDraftWriterLock(data, use));
  } finally { for (const lock of locks.reverse()) await new Promise<void>(accept => lock.close(() => accept())); }
}
function database(path: string, readonly = true, key?: Buffer) {
  const db = openDatabase(path, { readonly, fileMustExist: true }, key);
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
export async function exportHomeServer(data: string, destination: string, password?: unknown) {
  let key: Buffer | undefined;
  let recovery: Buffer | undefined;
  if (protectedStorageRequired(data)) {
    if ((await dataSecurityState(data)).phase !== 'encrypted') throw new Error('Finish or recover data protection before moving this home.');
    recovery = await readFile(recoveryPath(data));
    key = await unwrapRecoveryKey(recovery, password);
    const local = dataKeyFor(join(data, 'ada.sqlite'));
    try { if (!local?.equals(key)) throw new Error('The master-password recovery record does not match this home.'); }
    catch (error) { key.fill(0); throw error; }
    finally { local?.fill(0); }
  }
  try { return await exportHome(data, destination, key, recovery); }
  finally { key?.fill(0); }
}
async function exportHome(data: string, destination: string, key?: Buffer, recovery?: Buffer) {
  data = await realpath(resolve(data)); destination = await realpath(resolve(destination)); await directory(destination);
  if (contained(data, destination) || data === destination) throw new Error("Save the transfer outside Ada's data folder.");
  return locked(data, async () => {
    if (key) await protectDataDirectory(data);
    if (!(await readInstallation(data)).serverPaused) throw new Error('Stop the server before exporting its home.');
    const previous = await readFile(join(data, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { version: number; direction: string; phase: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (previous && (previous.version !== 1 || previous.direction !== 'incoming' || previous.phase !== 'complete')) throw new Error('This server already has a home transfer. Cancel an exported move or finish an interrupted import before exporting again.');
    if ((await new EngineState(data).handoffs()).some(value => !['committed', 'failed'].includes(value.phase))) throw new Error('Finish or recover the pending runtime switch before moving this server.');
    if ((await new EngineState(data).status()).changes.some(value => value.status === 'pending')) throw new Error('Finish or cancel the queued engine switch before moving this server.');
    const modules = new RuntimeReleases(data);
    if ((await modules.switches()).some(value => !value.result) || (await modules.selection())?.provisional) throw new Error('Finish or recover the queued module switch before moving this server.');
    const id = randomUUID(), target = join(destination, `Ada-home-${id}`), publication = `${target}.staging`;
    const staging = key ? join(data, `home-export-${id}`) : publication;
    await mkdir(staging);
    let retainedPublication = false;
    try {
      const db = database(join(data, 'ada.sqlite'), true, key);
      let summary: ReturnType<typeof counts>;
      let schema: number;
      try {
        if (db.prepare("SELECT 1 FROM input_handling WHERE status IN ('pending','interpreting') LIMIT 1").get()) throw new Error('Finish interpreting saved inputs before stopping and exporting this server. No queued request was moved or retried.');
        if (db.prepare("SELECT 1 FROM knowledge_deletion_job WHERE state='files_pending' LIMIT 1").get()) throw new Error('Finish local deletion cleanup before moving this server, so erased workspace copies cannot enter the transfer.');
        if (db.prepare("SELECT 1 FROM operation_attempt WHERE outcome IN ('pending','uncertain') OR released=0 LIMIT 1").get()) throw new Error('Resolve unfinished external effects before moving this server. No task was retried.');
        summary = counts(db); schema = Number(db.pragma('user_version', { simple: true })); copyDatabase(db, join(staging, 'ada.sqlite'), key);
      } finally { db.close(); }
      const snapshot = database(join(staging, 'ada.sqlite'), false, key);
      try { snapshot.pragma('journal_mode=DELETE'); } finally { snapshot.close(); }
      const files = await copy(data, await inventory(data, roots), staging);
      const drafts: string[] = await readdir(join(data, 'desktop')).then(names => names.filter(name => name === 'input.json' || name.startsWith('input.json.')).map(name => `desktop/${name}`)).catch(error => { if (error.code !== 'ENOENT') throw error; return [] as string[]; });
      if (drafts.includes('desktop/input.json')) {
        const input = JSON.parse((await readStoredFile(join(data, 'desktop/input.json'), 16 * 1024 * 1024)).toString()) as { outbox?: unknown[]; toolkit?: unknown[]; controls?: unknown[] };
        if (!Array.isArray(input.outbox) || [input.outbox, input.toolkit, input.controls].some(values => values?.length)) throw new Error('Finish sending queued messages and actions before exporting this home. Your saved input was preserved.');
      }
      files.push(...await copy(data, await inventory(data, [...drafts, ...portableSettings, ...(key ? protectedMetadata : [])]), staging));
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
      if (await present(join(data, 'discord.credentials.dpapi'))) credentials.push('discord');
      for(const entry of files.filter(file=>/^(?:plugins|desktop-plugins)\/credentials\/[a-f0-9]{64}\/[A-Za-z][A-Za-z0-9_-]*\.json$/.test(file.path))){
        const record=JSON.parse(await readFile(join(staging,entry.path),'utf8'));
        if(record.encrypted){delete record.encrypted;record.disconnected=true;record.migrated=true;record.revision=(Number.isSafeInteger(record.revision)?record.revision:0)+1;record.reconnectRequired=true;await writeFile(join(staging,entry.path),JSON.stringify(record));Object.assign(entry,await fileIdentity(join(staging,entry.path),noSignal));credentials.push((entry.path.startsWith('desktop-plugins/')?'desktop-plugin:':'plugin:')+entry.path.split('/')[2]+'/'+entry.path.split('/')[3]!.slice(0,-5));}
      }
      const manifest: HomeMigration = { version: 1, id, createdAt: new Date().toISOString(), sourceDirectory: data,
        ...(repository ? { sourceRepository: repository } : {}), ...(sourceCommit ? { sourceCommit } : {}), files: files.sort((a, b) => a.path.localeCompare(b.path)), schema, credentials, ...summary,
        ...(key ? { protection: { version: 1 as const, recoveryHash: createHash('sha256').update(recovery!).digest('hex') } } : {}) };
      await publish(join(staging, 'manifest.json'), manifest); await verifyHome(staging, key);
      if (key) await sealHomeTransfer(staging, publication, key, recovery!);
      // This durable hold prevents the old host from restarting its migrated tasks.
      await publish(join(data, 'home-migration.json'), { version: 1, id, direction: 'outgoing', phase: 'exported', bundle: target, createdAt: manifest.createdAt });
      retainedPublication = true;
      await rename(publication, target);
      return { bundle: target, tasks: manifest.tasks, records: manifest.records, credentials, message: 'Transfer saved. This server stays stopped until you cancel the move.' };
    } finally {
      if (staging !== publication || !retainedPublication) await rm(staging, { recursive: true, force: true });
      if (staging !== publication && !retainedPublication) await rm(publication, { recursive: true, force: true });
    }
  });
}

export async function verifyHomeServer(bundle: string, password?: unknown): Promise<HomeMigration> {
  if (await isEncryptedHomeTransfer(bundle)) return withUnlockedHomeTransfer(bundle, password, (directory, key, recoveryHash) => verifyHome(directory, key, recoveryHash));
  return verifyHome(bundle);
}
async function verifyHome(bundle: string, key?: Buffer, recoveryHash?: string): Promise<HomeMigration> {
  bundle = await realpath(resolve(bundle)); await directory(bundle);
  const text = await readFile(join(bundle, 'manifest.json'), 'utf8'); if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw new Error('The transfer manifest is too large.');
  const value = JSON.parse(text) as HomeMigration;
  if (value.protection && (!key || value.protection.version !== 1 || !/^[a-f0-9]{64}$/.test(value.protection.recoveryHash))) throw new Error('This encrypted home requires its master password.');
  if (recoveryHash && value.protection?.recoveryHash !== recoveryHash) throw new Error('The encrypted transfer recovery record does not match its home.');
  if (key && !value.protection) throw new Error('The encrypted transfer is missing its protection state.');
  if (value.version !== 1 || !uuid.test(value.id) || typeof value.sourceDirectory !== 'string' || !isAbsolute(value.sourceDirectory) || !supportsHomeStorageSchema(value.schema) || !Array.isArray(value.files) || value.files.length > 250_000 ||
      !Number.isSafeInteger(value.tasks) || value.tasks < 0 || !Number.isSafeInteger(value.records) || value.records < 0 ||
      (value.sourceCommit !== undefined && (typeof value.sourceCommit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.sourceCommit))) ||
      !Array.isArray(value.credentials) || value.credentials.some(name => !['openrouter', 'zen', 'serper', 'discord'].includes(name)&&!/^(?:plugin|desktop-plugin):[a-f0-9]{64}\/[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)) || !Number.isFinite(Date.parse(value.createdAt))) throw new Error('Invalid Ada home transfer.');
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
  if (value.protection) {
    if (!expected.has('data-protection.json') || !expected.has('security/master-password.json')) throw new Error('The encrypted home is missing recovery metadata.');
    const recovery = await readFile(join(bundle, 'security/master-password.json'));
    const marker = JSON.parse(await readFile(join(bundle, 'data-protection.json'), 'utf8')) as { version?: number; phase?: string; recoveryHash?: string };
    if (createHash('sha256').update(recovery).digest('hex') !== value.protection.recoveryHash || marker.version !== 1 || marker.phase !== 'encrypted' || marker.recoveryHash !== value.protection.recoveryHash) throw new Error('The encrypted home recovery metadata changed.');
    for (const entry of value.files.filter(file => file.path.startsWith('desktop/input.json') || /^(?:plugins|desktop-plugins)\/(?:state|owner-actions)\//.test(file.path))) {
      const input = await openStoredFile(join(bundle, entry.path), false, key);
      try {
        const bytes = Buffer.alloc(64 * 1024); let position = 0;
        try { while (true) { const next = await input.read(bytes, 0, bytes.length, position); if (!next.bytesRead) break; position += next.bytesRead; } }
        finally { bytes.fill(0); }
      } finally { await input.close(); }
    }
  } else if (value.files.some(file => protectedMetadata.includes(file.path))) throw new Error('Unexpected data protection metadata in an unencrypted transfer.');
  const db = database(join(bundle, 'ada.sqlite'), true, key);
  try {
    const actual = counts(db);
    if (Number(db.pragma('user_version', { simple: true })) !== value.schema || actual.tasks !== value.tasks || actual.records !== value.records) throw new Error('The transfer database does not match its manifest.');
    for (const row of db.prepare('SELECT hash,bytes FROM managed_asset WHERE hash IN (SELECT hash FROM knowledge_asset UNION SELECT asset_hash FROM source_import UNION SELECT json_extract(a.value,\'$.hash\') FROM knowledge_revision r,json_each(r.attributes_json,\'$.attachments\') a)').all() as { hash: string; bytes: number }[]) {
      const file = entries.get(`assets/${row.hash.slice(0, 2)}/${row.hash}`);
      if (!file) throw new Error('A referenced managed asset is missing from this transfer.');
      if (key) {
        const reader = await openStoredFile(join(bundle, file.path), false, key);
        try {
          const stat = await reader.stat(), digest = createHash('sha256'), buffer = Buffer.alloc(64 * 1024); let offset = 0;
          while (offset < stat.size) { const read = await reader.read(buffer, 0, Math.min(buffer.length, stat.size - offset), offset); if (!read.bytesRead) throw new Error('The managed asset was truncated.'); digest.update(buffer.subarray(0, read.bytesRead)); offset += read.bytesRead; }
          buffer.fill(0);
          if (stat.size !== row.bytes || digest.digest('hex') !== row.hash) throw new Error('A referenced managed asset failed verification.');
        } finally { await reader.close(); }
      } else if (file.hash !== row.hash || file.bytes !== row.bytes) throw new Error('A referenced managed asset is missing from this transfer.');
    }
  } finally { db.close(); }
  return value;
}

function relocated(value: unknown, mappings: { from: string; to: string }[], field?: string): unknown {
  if (typeof value === 'string') {
    if (field && ['workspace', 'repository', 'node', 'server', 'desktop', 'path', 'cwd','candidate','baseline','packagePath'].includes(field)) for (const map of mappings) if (isAbsolute(value) && (resolve(value).toLowerCase() === resolve(map.from).toLowerCase() || contained(map.from, value))) return resolve(map.to, relative(map.from, value));
    return value;
  }
  if (Array.isArray(value)) return value.map(item => relocated(item, mappings, field));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relocated(item, mappings, key)]));
  return value;
}
async function relocate(staging: string, data: string, manifest: HomeMigration, key?: Buffer) {
  const mappings = [{ from: manifest.sourceDirectory, to: data }, ...(manifest.sourceRepository ? [{ from: manifest.sourceRepository, to: join(data, 'development/checkout') }] : [])];
  const db = database(join(staging, 'ada.sqlite'), false, key);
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
  const metadata = (await inventory(staging, ['self-changes', 'engine-releases','plugin-compositions','plugins/selection.json','desktop-plugins/selection.json',...portableSettings])).filter(path => path.endsWith('/proposal.json') || path.endsWith('/criteria.json') || path === 'engine-releases/installed.json' || path === 'engine-releases/installed.json.recovery'||/^(?:plugins|desktop-plugins)\/selection.json$/.test(path)||portableSettings.includes(path)||path.startsWith('plugin-compositions/')&&path.endsWith('.json'));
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
  for (const path of await inventory(staging, ['development/checkout/.git/worktrees', 'workspaces','self-changes','plugin-compositions'])) if (path.endsWith('/.git') || /\/\.git\/worktrees\/[^/]+\/gitdir$/.test(`/${path}`)) {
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

export async function importHomeServer(data: string, bundle: string, password?: unknown) {
  data = await realpath(resolve(data)); bundle = await realpath(resolve(bundle));
  if (data === bundle || contained(data, bundle) || contained(bundle, data)) throw new Error("Choose a transfer outside Ada's data folder.");
  if (await isEncryptedHomeTransfer(bundle)) return withUnlockedHomeTransfer(bundle, password, (directory, key, recoveryHash) => importHome(data, directory, key, bundle, recoveryHash));
  return importHome(data, bundle);
}
async function importHome(data: string, bundle: string, key?: Buffer, originalBundle = bundle, recoveryHash?: string) {
  data = await realpath(resolve(data)); bundle = await realpath(resolve(bundle));
  if (data === bundle || contained(data, bundle) || contained(bundle, data)) throw new Error("Choose a transfer outside Ada's data folder.");
  return locked(data, async () => {
    if (key) await protectDataDirectory(data);
    const installation = await readInstallation(data);
    if (!installation.components.server || !installation.serverPaused) throw new Error('Install Ada Server and stop it before importing a home.');
    const manifest = await verifyHome(bundle, key, recoveryHash), seal = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
    const receipt = await readFile(join(data, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { id: string; direction: string; phase: string; seal: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (receipt && (receipt.direction !== 'incoming' || receipt.id !== manifest.id || receipt.seal !== seal)) throw new Error('This PC already has another home migration. Keep its data intact.');
    if (receipt?.phase === 'complete') return { bundle: originalBundle, tasks: manifest.tasks, records: manifest.records, credentials: manifest.credentials, message: 'This home was already imported. Current data was kept.' };
    if (!receipt && protectedStorageRequired(data)) throw new Error('Import into a new server before enabling its local data protection. Existing encrypted data was preserved.');
    if (!receipt && await present(join(data, 'desktop/input.json'))) {
      const input = JSON.parse((await readStoredFile(join(data, 'desktop/input.json'), 16 * 1024 * 1024)).toString()) as { draft?: string; outbox?: unknown[]; draftAttachments?: unknown[]; toolkit?: unknown[]; controls?: unknown[] };
      if (typeof input.draft !== 'string' || !Array.isArray(input.outbox) || input.draft.length || [input.outbox, input.draftAttachments, input.toolkit, input.controls].some(values => values?.length)) throw new Error('Save or clear this PC\'s draft and queued actions before importing another home. Existing input was preserved.');
    }
    if (!receipt && (await readdir(join(data, 'desktop')).catch(error => { if (error.code !== 'ENOENT') throw error; return [] as string[]; })).some(name => name.startsWith('input.json.'))) throw new Error('This PC has retained draft recovery copies. Import into a new server; existing draft backups were preserved.');
    if (!receipt && await present(join(data, 'ada.sqlite'))) {
      const db = database(join(data, 'ada.sqlite'));
      try { const actual = counts(db); if (actual.tasks || actual.records || db.prepare('SELECT 1 FROM input_command LIMIT 1').get() || db.prepare('SELECT 1 FROM knowledge_erasure LIMIT 1').get() || db.prepare('SELECT 1 FROM model_attempt LIMIT 1').get()) throw new Error('Import into a new server. Use knowledge sync to combine existing servers without replacing their tasks, model call history or deletion markers.'); } finally { db.close(); }
    }
    const staging = join(data, `home-import-${manifest.id}`);
    if (await present(staging)) { if (!receipt) throw new Error('An earlier import is retained for recovery. Inspect its migration receipt.'); await directory(staging); await rm(staging, { recursive: true }); }
    // Do not merge candidate/release directories into an unrelated installation.
    for (const root of roots) if (!receipt && await present(join(data, root))) {
      const files = await inventory(data, [root], false);
      const localInstallationOnly = root === 'engine-releases' && files.every(path => /^engine-releases\/(?:installed\.json(?:\.recovery)?|(?:desktop|manager)-(?:status|failed)\.json)$/.test(path)) || (root==='plugins'||root==='desktop-plugins')&&await installationPluginsOnly(data,root,files);
      if (files.length && !localInstallationOnly) throw new Error('This server already has retained files or source history. Import into a new installation.');
    }
    await mkdir(staging);
    let publishing = false;
    try {
      const copied = await copy(bundle, manifest.files.map(file => file.path), staging);
      const expected = new Map(manifest.files.map(file => [file.path, file]));
      if (copied.some(file => file.hash !== expected.get(file.path)?.hash || file.bytes !== expected.get(file.path)?.bytes)) throw new Error('The transfer changed after verification. Nothing was imported.');
      await relocate(staging, data, manifest, key);
      if (key) await saveProtectedJson(join(staging, dataKeyName), { version: 1, key: key.toString('hex') });
      await publish(join(data, 'home-migration.json'), { version: 1, id: manifest.id, direction: 'incoming', phase: 'publishing', seal, bundle: originalBundle, createdAt: new Date().toISOString() }); publishing = true;
      for (const root of roots) if (await present(join(staging, root))) { await rm(join(data, root), { recursive: true, force: true }); await mkdir(dirname(join(data, root)), { recursive: true }); await rename(join(staging, root), join(data, root)); }
      if (await present(join(staging, 'source-checkout.json'))) await rename(join(staging, 'source-checkout.json'), join(data, 'source-checkout.json'));
      for (const suffix of ['', '-wal', '-shm']) await rm(join(data, `ada.sqlite${suffix}`), { force: true });
      await rename(join(staging, 'ada.sqlite'), join(data, 'ada.sqlite'));
      for (const path of manifest.files.map(file => file.path).filter(path => path.startsWith('desktop/input.json') || protectedMetadata.includes(path)||portableSettings.includes(path))) {
        await mkdir(dirname(join(data, path)), { recursive: true }); await rename(join(staging, path), join(data, path));
      }
      if (key) { await rename(join(staging, `${dataKeyName}.dpapi`), join(data, `${dataKeyName}.dpapi`)); forgetDataKey(data); }
      await writeInstallation(data, { ...installation, serverPaused: true });
      await publish(join(data, 'home-migration.json'), { version: 1, id: manifest.id, direction: 'incoming', phase: 'complete', seal, bundle: originalBundle, sourceDirectory: manifest.sourceDirectory, createdAt: new Date().toISOString(), credentials: manifest.credentials });
      return { bundle: originalBundle, tasks: manifest.tasks, records: manifest.records, credentials: manifest.credentials, message: 'Home imported. Start the server, reconnect your models, and resume the tasks and schedules you want to continue.' };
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
