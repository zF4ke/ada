import { copyFile, lstat, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { atomicJson, optionalJson, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { rollbackPluginInstallation, type PluginPreservationReview, type PreparedPluginInstall } from './plugin-preservation.ts';
import type { Components, Installation } from '../installation.ts';
import { WindowsProcess, processEnvironment } from '../../../server/src/work/process.ts';
import { readConnection } from '../connection.ts';
import { readStoredFile } from '../../../../packages/security/src/files.ts';
import { serverShutdownPolicy } from '../../../../packages/protocol/src/shutdown.ts';
import { schemaMigrationPolicy } from '../../../../packages/protocol/src/schema-migration.ts';
import type { Connection } from '../../../../packages/protocol/src/index.ts';

export type InstallPhase = 'prepared' | 'quiescing' | 'quiesced' | 'swapping' | 'swapped' | 'metadata' | 'confirming' | 'confirmed' | 'rolling-back' | 'restored' | 'blocked';
type Snapshot = { path: string; before: string | null; allowed: (string | null)[] };
export type InstallMigration = { lower: string; higher: string; direction: 'forward' | 'reverse'; migration: string; fromSchema: string; toSchema: string };
export type InstallJournal = { version: 1; id: string; nonce: string; owner: number; createdAt: string; updatedAt: string; phase: InstallPhase;
  source: string; target: string; staging: string; backup: string; failed: string; previous: boolean; updates: Components; components: Components;
  installation: Installation; wasRunning: boolean; snapshots: Snapshot[]; plugins?: PluginPreservationReview; prepared?: PreparedPluginInstall; replace?: boolean; migration?: InstallMigration;
  namespaceSnapshots: { namespace: 'plugins' | 'desktop-plugins'; before: string | null }[];
  serverRuntime?: string;
  ownerIdentity?: { executable: string; creation: string };
  attempts: string[]; executableSeals?: { previous: string | null; candidate: string }; error?: string; workerReady?: boolean; restartReady?: boolean; restartAttempted?: boolean };
export type InstallRecoveryHooks = { stop?(journal: InstallJournal): Promise<void>; verify?(journal: InstallJournal): Promise<void>; restart?(journal: InstallJournal): Promise<void>;
  point?(name: string, journal: InstallJournal): Promise<void>; worker?: false; runningDesktop?(target: string): Promise<boolean> };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const phases: InstallPhase[] = ['prepared', 'quiescing', 'quiesced', 'swapping', 'swapped', 'metadata', 'confirming', 'confirmed', 'rolling-back', 'restored', 'blocked'];
const terminal = (phase: InstallPhase) => phase === 'confirmed' || phase === 'restored';
const bytesHash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const metadata = ['installation.json', 'runtime-releases/active.json', 'runtime-releases/active.json.recovery', 'engine-releases/active.json',
  'engine-releases/active.json.recovery', 'engine-releases/installed.json', 'engine-releases/installed.json.recovery',
  'desktop/runtime-installed.json', 'desktop/runtime-failed.json', 'desktop/runtime-status.json', 'desktop/engine-installed.json', 'desktop/engine-failed.json', 'desktop/engine-status.json'];

function child(root: string, path: string) {
  const local = relative(resolve(root), resolve(path));
  if (!local || isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Invalid installer recovery path.');
  return resolve(path);
}
function folder(data: string, id: string) { if (!uuid.test(id)) throw new Error('Invalid install transaction.'); return child(data, join(data, 'setup-recovery', id)); }
export const installJournalPath = (data: string, id: string) => join(folder(data, id), 'journal.json');
export async function saveInstallJournal(data: string, journal: InstallJournal) {
  journal.updatedAt = new Date().toISOString();
  for (let attempt = 0; ; attempt++) {
    try { await atomicJson(installJournalPath(data, journal.id), journal); return; }
    catch (error) { if (attempt >= 19 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; await pause(Math.min(25 * (attempt + 1), 200)); }
  }
}
export async function readInstallJournal(data: string, id: string) {
  const value = await optionalJson<InstallJournal>(installJournalPath(data, id));
  const encoded = (bytes: unknown) => bytes === null || typeof bytes === 'string' && Buffer.from(bytes, 'base64').toString('base64') === bytes;
  if (!value || value.version !== 1 || value.id !== id || !uuid.test(value.nonce) || !Number.isSafeInteger(value.owner) || value.owner < 1 || !phases.includes(value.phase) ||
    !Array.isArray(value.snapshots) || !Array.isArray(value.attempts) || value.attempts.some(attempt => !uuid.test(attempt)) || !Array.isArray(value.namespaceSnapshots) || value.namespaceSnapshots.length !== 2 ||
    typeof value.previous !== 'boolean' || typeof value.wasRunning !== 'boolean' || !isAbsolute(value.source) || ![value.updates, value.components].every(components => components && typeof components.client === 'boolean' && typeof components.server === 'boolean')) throw new Error('Invalid retained installer recovery journal.');
  for (const path of [value.target, value.staging, value.backup, value.failed]) child(data, path);
  if (resolve(value.target) !== resolve(data, 'app') || resolve(value.backup) !== resolve(data, `app.previous-${value.owner}-${id}`) || resolve(value.failed) !== resolve(data, `app.failed-${id}`) ||
    !new RegExp(`^app\\.setup-${value.owner}-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$`, 'i').test(relative(data, value.staging))) throw new Error('Invalid retained installer destination.');
  if (value.snapshots.length !== metadata.length || new Set(value.snapshots.map(snapshot => snapshot.path)).size !== metadata.length) throw new Error('Incomplete installer metadata snapshot.');
  for (const snapshot of value.snapshots) if (!metadata.includes(snapshot.path) || !encoded(snapshot.before) || !Array.isArray(snapshot.allowed) || snapshot.allowed.some(bytes => !encoded(bytes))) throw new Error('Invalid installer metadata snapshot.');
  const namespaces = new Set<string>();
  for (const item of value.namespaceSnapshots) { if (!['plugins', 'desktop-plugins'].includes(item.namespace) || namespaces.has(item.namespace) || !encoded(item.before)) throw new Error('Invalid installer namespace snapshot.'); namespaces.add(item.namespace); }
  if (value.plugins && (!Array.isArray(value.plugins.namespaces) || new Set(value.plugins.namespaces.map(item => item.namespace)).size !== value.plugins.namespaces.length || value.plugins.namespaces.some(item => !['plugins', 'desktop-plugins'].includes(item.namespace)))) throw new Error('Invalid installer plugin recovery snapshot.');
  if (value.serverRuntime) child(data, value.serverRuntime);
  if (value.ownerIdentity && (!isAbsolute(value.ownerIdentity.executable) || !/^\d{15,20}$/.test(value.ownerIdentity.creation))) throw new Error('Invalid installer owner identity.');
  if (value.executableSeals && ![value.executableSeals.previous, value.executableSeals.candidate].every(hash => hash === null || typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) throw new Error('Invalid installer executable seal.');
  return value;
}
export async function installJournals(data: string) {
  const names = await readdir(join(data, 'setup-recovery')).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  const journals: InstallJournal[] = [];
  for (const id of names.filter(name => uuid.test(name))) {
    const root = folder(data, id);
    if (!await lstat(installJournalPath(data, id)).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; }) && !await lstat(join(root, 'inputs.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) continue;
    journals.push(await readInstallJournal(data, id));
  }
  return journals;
}
export async function assertInstallAvailable(data: string) {
  if ((await installJournals(data)).some(journal => !terminal(journal.phase) && !(journal.phase === 'confirming' && journal.id === process.env.ADA_INSTALL_START_ID && journal.nonce === process.env.ADA_INSTALL_START_NONCE))) throw new Error('Ada Setup has an unfinished recovery transaction. Open Setup to recover the retained installation before starting Ada.');
}
export async function protectedInstallBackups(data: string) {
  const journals = await installJournals(data), confirmed = journals.filter(item => item.phase === 'confirmed').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return new Set(journals.filter(item => !terminal(item.phase) || item.id === confirmed?.id).map(item => resolve(item.backup).toLowerCase()));
}
async function fileBytes(path: string) { return readFile(path).then(bytes => bytes.toString('base64'), error => { if (error.code === 'ENOENT') return null; throw error; }); }
async function atomicBytes(path: string, bytes: string | null) {
  if (bytes === null) { await rm(path, { force: true }); return; }
  await mkdir(dirname(path), { recursive: true }); const next = `${path}.${randomUUID()}.setup`;
  try {
    const file = await open(next, 'wx', 0o600);
    try { await file.writeFile(Buffer.from(bytes, 'base64')); await file.sync(); } finally { await file.close(); }
    for (let attempt = 0; ; attempt++) {
      try { await rename(next, path); break; }
      catch (error) { if (attempt >= 19 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error; await pause(Math.min(25 * (attempt + 1), 200)); }
    }
  } finally { await rm(next, { force: true }); }
}
export async function prepareInstallJournal(data: string, input: Omit<InstallJournal, 'version' | 'id' | 'nonce' | 'owner' | 'createdAt' | 'updatedAt' | 'phase' | 'snapshots' | 'namespaceSnapshots' | 'attempts' | 'backup' | 'failed'>) {
  await assertInstallAvailable(data);
  const id = randomUUID(), now = new Date().toISOString();
  const snapshots = await Promise.all(metadata.map(async path => ({ path, before: await fileBytes(join(data, path)), allowed: [] as (string | null)[] })));
  const namespaceSnapshots = await Promise.all((['plugins', 'desktop-plugins'] as const).map(async namespace => ({ namespace, before: await fileBytes(join(data, namespace, 'selection.json')) })));
  const journal: InstallJournal = { ...input, version: 1, id, nonce: randomUUID(), owner: process.pid, phase: 'prepared', createdAt: now, updatedAt: now, snapshots, namespaceSnapshots, attempts: [],
    backup: join(data, `app.previous-${process.pid}-${id}`), failed: join(data, `app.failed-${id}`) };
  await saveInstallJournal(data, journal); return journal;
}
export async function writeInstallMetadata(data: string, journal: InstallJournal, path: string, value: unknown) {
  const snapshot = journal.snapshots.find(item => item.path === path); if (!snapshot) throw new Error('Installer metadata was not snapshotted.');
  const bytes = value === undefined ? null : Buffer.from(JSON.stringify(value)).toString('base64');
  if (!snapshot.allowed.includes(bytes)) snapshot.allowed.push(bytes);
  await saveInstallJournal(data, journal); await atomicBytes(join(data, path), bytes);
}
export async function requireInstallSeal(data: string, journal: InstallJournal) {
  for (const item of journal.snapshots) {
    const expected = item.allowed.length ? item.allowed[item.allowed.length - 1] : item.before;
    if (await fileBytes(join(data, item.path)) !== expected) throw new Error('Installed runtime or installation settings changed during Setup. Review the update again.');
  }
  for (const item of journal.namespaceSnapshots) if (await fileBytes(join(data, item.namespace, 'selection.json')) !== item.before) throw new Error('Plugin selections changed during Setup. Review the update again.');
}
export async function sealInstallExecutables(data: string, journal: InstallJournal) {
  const previous = journal.previous ? await readFile(join(journal.target, 'Ada.exe')).then(bytesHash, error => { if (error.code === 'ENOENT') return null; throw error; }) : null;
  journal.executableSeals = { previous, candidate: bytesHash(await readFile(join(journal.staging, 'Ada.exe'))) };
  await saveInstallJournal(data, journal);
}
async function validateInstallDirectories(journal: InstallJournal) {
  if (!journal.executableSeals) return;
  const executable = async (root: string) => readFile(join(root, 'Ada.exe')).then(bytesHash, error => { if (error.code === 'ENOENT') return null; throw error; });
  const backup = await executable(journal.backup), target = await executable(journal.target), failed = await executable(journal.failed);
  const backupExists = await lstat(journal.backup).then(() => true, () => false), targetExists = await lstat(journal.target).then(() => true, () => false);
  if (backup !== null && backup !== journal.executableSeals.previous || failed !== null && failed !== journal.executableSeals.candidate || target !== null && ![journal.executableSeals.previous, journal.executableSeals.candidate].includes(target)) throw new Error('An application directory changed outside Setup. Recovery retained all executable folders.');
  if (journal.previous && !backupExists && (!targetExists || target !== journal.executableSeals.previous)) throw new Error('The retained previous application is missing. Restore it from the protected recovery inputs before continuing.');
}
export async function stopInstalledServer(data: string, journal: InstallJournal) {
  const runtime = folder(data, journal.id);
  await ownedInstallProcess(data, journal, runtime, join(runtime, 'node.exe'), [join(runtime, 'stop-server.cjs'), resolve(data)], { timeout: serverShutdownPolicy.commandMs });
}
export async function moveInstallDirectory(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try { await rename(from, to); return; }
    catch (error) {
      if (attempt >= 19 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await pause(Math.min(50 * (attempt + 1), 250));
    }
  }
}
export async function localServerRunning(data: string, installedLocalServer: boolean) {
  if (!installedLocalServer) return false;
  let record: { host?: string; pid?: number };
  try { record = JSON.parse((await readStoredFile(join(data, 'connection.json'))).toString('utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  if (record.host && !['localhost', '127.0.0.1', '::1'].includes(record.host)) throw new Error('The installed server record is remote. Setup will not stop it.');
  if (!Number.isSafeInteger(record.pid) || record.pid! < 1) throw new Error('The installed local server process is unknown.');
  try { process.kill(record.pid!, 0); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
}
export async function ownedInstallProcess(data: string, journal: InstallJournal, root: string, executable: string, args: string[], options: { desktop?: boolean; environment?: Record<string, string>; timeout?: number; operation?: string } = {}) {
  const attempt = randomUUID(); journal.attempts.push(attempt); await saveInstallJournal(data, journal);
  const helper = join(folder(data, journal.id), 'AdaJob.exe');
  const signal = AbortSignal.timeout(options.timeout ?? 180_000);
  const result = await new WindowsProcess(helper).run({ attempt, executable, arguments: args, cwd: root,
    environment: options.environment ?? processEnvironment(), ...(options.desktop ? { desktop: 'isolated' as const } : {}) }, signal, async () => true);
  if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released) throw Object.assign(new Error(result.stderr.trim() || result.error ||
    (signal.aborted ? `${options.operation ?? 'The installer process'} exceeded its time limit.` : `${options.operation ?? 'The installed runtime'} did not complete.`)), { code: result.exitCode });
  return result.stdout;
}
export async function cacheInstallRecovery(data: string, journal: InstallJournal) {
  const destination = folder(data, journal.id), runtime = join(journal.source, 'resources/server');
  await mkdir(destination, { recursive: true });
  for (const name of ['node.exe', 'AdaJob.exe', 'install-recovery-worker.cjs', 'stop-server.cjs']) {
    const path = join(runtime, name), entry = await lstat(path); if (!entry.isFile() || entry.isSymbolicLink()) throw new Error('The installer recovery runtime is incomplete.');
    await copyFile(path, join(destination, name));
  }
  const seals = await Promise.all(['node.exe', 'AdaJob.exe', 'install-recovery-worker.cjs', 'stop-server.cjs'].map(async name => ({ name, hash: bytesHash(await readFile(join(destination, name))) })));
  await atomicJson(join(destination, 'inputs.json'), seals);
  journal.ownerIdentity = await processIdentity(journal.owner); if (!journal.ownerIdentity) throw new Error('Setup could not retain its process creation identity.');
  await saveInstallJournal(data, journal);
}
async function processIdentity(pid: number) {
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid Setup owner process.');
  const script = `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){ @{executable=$p.Path;creation=$p.StartTime.ToUniversalTime().Ticks.ToString()} | ConvertTo-Json -Compress }`;
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000, maxBuffer: 4096 });
  if (!stdout.trim()) return undefined;
  const identity = JSON.parse(stdout) as { executable: string; creation: string };
  if (!identity.executable || !isAbsolute(identity.executable) || !/^\d{15,20}$/.test(identity.creation)) throw new Error('Setup process creation identity is unavailable.');
  return identity;
}
export async function installOwnerAlive(journal: InstallJournal, verifyCreation = false) {
  try { process.kill(journal.owner, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
  if (verifyCreation && journal.ownerIdentity) {
    try { const current = await processIdentity(journal.owner); return Boolean(current && current.creation === journal.ownerIdentity.creation && resolve(current.executable).toLowerCase() === resolve(journal.ownerIdentity.executable).toLowerCase()); }
    catch { return true; }
  }
  return true;
}
export async function launchInstallRecovery(data: string, journal: InstallJournal) {
  const root = folder(data, journal.id), seals = await optionalJson<{ name: string; hash: string }[]>(join(root, 'inputs.json'));
  if (!seals || seals.length !== 4) throw new Error('Installer recovery inputs are missing.');
  for (const item of seals) if (!['node.exe', 'AdaJob.exe', 'install-recovery-worker.cjs', 'stop-server.cjs'].includes(item.name) || bytesHash(await readFile(join(root, item.name))) !== item.hash) throw new Error('Installer recovery inputs changed.');
  const log = await open(join(root, 'recovery-worker.log'), 'a', 0o600);
  try {
    const worker = spawn(join(root, 'node.exe'), [join(root, 'install-recovery-worker.cjs'), resolve(data), journal.id, journal.nonce], { detached: true, stdio: ['ignore', log.fd, log.fd], windowsHide: true, env: processEnvironment(data) });
    await new Promise<void>((resolve, reject) => { worker.once('spawn', resolve); worker.once('error', reject); }); worker.unref();
  } finally { await log.close(); }
  const until = Date.now() + 10_000;
  while (Date.now() < until) { if ((await optionalJson<{ nonce: string }>(join(root, 'worker-ready.json')))?.nonce === journal.nonce) return; await pause(50); }
  throw new Error('The independent installer recovery worker did not become ready.');
}
export async function prepareInstallMigration(data: string, journal: InstallJournal, lower: string, higher: string, direction: 'forward' | 'reverse') {
  const { parseSchemaMigration, schemaMigrationIdentity } = await import('../../../server/src/self-change/schema-contract.ts');
  const plan = parseSchemaMigration(JSON.parse(await readFile(join(higher, 'resources/server/schema-change.json'), 'utf8')));
  const raw = await ownedInstallProcess(data, journal, higher, join(higher, 'resources/server/node.exe'), [join(higher, 'resources/server/schema-worker.cjs'), join(data, 'ada.sqlite'), join(higher, 'resources/server/schema-change.json'), direction, journal.id, 'evaluate', JSON.stringify({ lower, higher })],
    { timeout: schemaMigrationPolicy.workerMs, operation: 'Database migration validation' });
  const evidence = JSON.parse(raw);
  if (evidence.migration !== schemaMigrationIdentity(plan) || evidence.direction !== direction || ![evidence.fromSchema, evidence.toSchema].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))) throw new Error('The schema evaluation did not match this installer.');
  journal.migration = { lower, higher, direction, migration: evidence.migration, fromSchema: evidence.fromSchema, toSchema: evidence.toSchema }; await saveInstallJournal(data, journal);
}
export async function applyInstallMigration(data: string, journal: InstallJournal, restore = false) {
  const migration = journal.migration; if (!migration) return;
  const candidate = restore && await lstat(journal.failed).then(() => true, () => false) ? journal.failed : await lstat(journal.target).then(() => true, () => false) ? journal.target : journal.staging;
  const retained = (path: string) => resolve(path) === resolve(journal.target) ? journal.backup : resolve(path) === resolve(journal.source) ? candidate : path;
  const higher = retained(migration.higher), lower = retained(migration.lower);
  const direction = restore ? migration.direction === 'forward' ? 'reverse' : 'forward' : migration.direction;
  const raw = await ownedInstallProcess(data, journal, higher, join(higher, 'resources/server/node.exe'), [join(higher, 'resources/server/schema-worker.cjs'), data, join(higher, 'resources/server/schema-change.json'), direction, journal.id, 'ensure', JSON.stringify({ lower, higher, fromSchema: migration.fromSchema, toSchema: migration.toSchema })],
    { timeout: schemaMigrationPolicy.workerMs, operation: 'Database migration' });
  const receipt = JSON.parse(raw); if (receipt.migration !== migration.migration || receipt.direction !== direction) throw new Error('The database migration receipt changed. Current data was retained.');
}
export async function verifyInstalledAda(data: string, journal: InstallJournal) {
  if (journal.components.server) {
    const runtime = journal.serverRuntime ?? join(journal.target, 'resources/server');
    const output = await ownedInstallProcess(data, journal, runtime, join(runtime, 'node.exe'), [join(runtime, 'engine-probe.cjs'), 'node', resolve(data)]);
    const result = JSON.parse(output), metadata = JSON.parse(await readFile(join(runtime, 'runtime.json'), 'utf8'));
    if (result.protocol !== 1 || result.nativeStorage !== true || result.existingDatabase !== true || result.schema !== metadata.schema) throw new Error('The installed server did not verify its current data.');
    await atomicJson(join(folder(data, journal.id), 'server-ready.json'), { nonce: journal.nonce, runtime: resolve(runtime), schema: result.schema, nativeStorage: true, confirmedAt: new Date().toISOString() });
  }
  const probe = join(folder(data, journal.id), 'desktop-probe'); await mkdir(probe, { recursive: true });
  await atomicJson(join(probe, 'installation.json'), { version: 1, components: { client: journal.components.client, server: !journal.components.client && journal.components.server }, serverPaused: true, startup: { clientAtLogin: false, serverAtLogin: false } });
  await ownedInstallProcess(data, journal, journal.target, join(journal.target, 'Ada.exe'), ['--background', '--ada-install-confirm'], { desktop: true,
    environment: { ...processEnvironment(probe), ADA_INSTALL_CONFIRM_DATA: resolve(data), ADA_INSTALL_CONFIRM_ID: journal.id, ADA_INSTALL_CONFIRM_NONCE: journal.nonce } });
  const receipt = await optionalJson<{ nonce: string; executable: string }>(join(folder(data, journal.id), 'desktop-ready.json'));
  if (receipt?.nonce !== journal.nonce || resolve(receipt.executable) !== resolve(journal.target, 'Ada.exe')) throw new Error('The installed desktop did not confirm startup.');
}
export async function confirmInstallDesktop(data: string, id: string, nonce: string, executable: string) {
  const journal = await readInstallJournal(data, id);
  if (journal.phase !== 'confirming' || journal.nonce !== nonce || resolve(executable) !== resolve(journal.target, 'Ada.exe')) throw new Error('Unexpected installer startup confirmation.');
  await atomicJson(join(folder(data, id), 'desktop-ready.json'), { nonce, executable: resolve(executable), confirmedAt: new Date().toISOString() });
}
class InstallStartupFailure extends Error {}
async function requireReadyServer(connection: Connection) {
  const response = await fetch(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` }, signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error('The local server has not confirmed readiness.');
  const health = await response.json() as { instanceId?: string; maintenance?: boolean; runtimeFailed?: boolean };
  if (health.instanceId !== connection.instanceId) throw new Error('The local server changed during startup.');
  if (health.runtimeFailed) throw new InstallStartupFailure('The installed server reported a runtime failure.');
  if (health.maintenance) throw new Error('The local server is still starting or under maintenance.');
}
export async function restartInstalledServer(data: string, journal: InstallJournal) {
  if (!journal.wasRunning || !journal.components.server || journal.installation.serverPaused) return;
  journal.restartAttempted = true; await saveInstallJournal(data, journal);
  const existing = await readConnection(data).catch(() => undefined);
  if (existing) { await requireReadyServer(existing); journal.restartReady = true; await saveInstallJournal(data, journal); return; }
  const child = spawn(join(journal.target, 'resources/server/node.exe'), [join(journal.target, 'resources/server/main.cjs'), resolve(data)], { detached: true, stdio: 'ignore', windowsHide: true,
    env: { ...processEnvironment(data), ADA_INSTALL_START_ID: journal.id, ADA_INSTALL_START_NONCE: journal.nonce } });
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    if (child.exitCode !== null && child.exitCode !== 0) throw new Error('The installed server exited before confirming startup.');
    try { await requireReadyServer(await readConnection(data)); journal.restartReady = true; await saveInstallJournal(data, journal); return; }
    catch (error) { if (error instanceof InstallStartupFailure) throw error; await pause(100); }
  }
  throw new Error('The installed server did not confirm authenticated readiness.');
}
async function validateMetadata(data: string, journal: InstallJournal) {
  for (const item of journal.snapshots) {
    const current = await fileBytes(join(data, item.path));
    if (current !== item.before && !item.allowed.includes(current)) throw new Error(`Installed metadata changed outside Setup: ${item.path}. Recovery retained both versions for review.`);
  }
}
async function restoreMetadata(data: string, journal: InstallJournal) {
  await validateMetadata(data, journal);
  for (const item of journal.snapshots) await atomicBytes(join(data, item.path), item.before);
}
export async function recoverInstall(data: string, id: string, hooks: InstallRecoveryHooks = {}) {
  return withFileLock(join(folder(data, id), 'recovery.lock'), async () => {
    const journal = await readInstallJournal(data, id); if (terminal(journal.phase)) return journal;
    try {
      for (const attempt of journal.attempts) if (hooks.worker !== false) {
        const processes = new WindowsProcess(join(folder(data, id), 'AdaJob.exe')), until = Date.now() + 10_000;
        while (!await processes.probeReleased(attempt)) { if (Date.now() >= until) throw new Error('A Setup process has not confirmed release. Recovery will not rename a live application folder.'); await pause(100); }
      }
      if ((journal.restartAttempted || journal.phase === 'quiescing') && journal.wasRunning && await localServerRunning(data, journal.components.server)) {
        try { if (hooks.stop) await hooks.stop(journal); else await stopInstalledServer(data, journal); }
        catch (error) { if ((error as { code?: number }).code === 20 && journal.phase === 'quiescing') journal.wasRunning = false; else throw error; }
      }
      await validateInstallDirectories(journal);
      await validateMetadata(data, journal);
      for (const item of journal.namespaceSnapshots) if (!journal.plugins?.namespaces.some(review => review.namespace === item.namespace && journal.updates[item.namespace === 'plugins' ? 'server' : 'client']) && await fileBytes(join(data, item.namespace, 'selection.json')) !== item.before) throw new Error(`Plugin namespace ${item.namespace} changed outside this installer transaction.`);
      // Validate every namespace and metadata file before moving executable paths.
      await rollbackPluginInstallation(data, journal.plugins, journal.updates, journal.prepared, journal.replace);
      await restoreMetadata(data, journal);
      journal.phase = 'rolling-back'; await saveInstallJournal(data, journal);
      const backup = await lstat(journal.backup).then(() => true, () => false);
      const target = await lstat(journal.target).then(() => true, () => false);
      if (backup) {
        if (target) await moveInstallDirectory(journal.target, journal.failed);
        await applyInstallMigration(data, journal, true);
        await moveInstallDirectory(journal.backup, journal.target);
      } else if (!journal.previous && ['swapped', 'metadata', 'confirming', 'blocked', 'rolling-back'].includes(journal.phase) && target) {
        await moveInstallDirectory(journal.target, journal.failed);
      }
      journal.phase = 'restored'; journal.restartAttempted = false; journal.restartReady = false; await saveInstallJournal(data, journal);
      if (hooks.restart) await hooks.restart(journal); else await restartInstalledServer(data, journal);
      return journal;
    } catch (error) { journal.phase = 'blocked'; journal.error = error instanceof Error ? error.message : 'Installer recovery failed.'; await saveInstallJournal(data, journal); throw error; }
  });
}
export async function installerBootstrapGate(data: string) {
  const pending = (await installJournals(data)).filter(journal => !terminal(journal.phase));
  if (!pending.length) return false;
  for (const journal of pending) {
    const ownerAlive = await installOwnerAlive(journal, true);
    if (!ownerAlive && journal.phase === 'prepared') await recoverInstall(data, journal.id);
    else if (!ownerAlive) await launchInstallRecovery(data, journal);
  }
  return (await installJournals(data)).some(journal => !terminal(journal.phase));
}
