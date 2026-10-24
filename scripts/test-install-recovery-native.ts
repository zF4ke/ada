import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { installAda } from '../apps/desktop/src/setup/install.ts';
import { installJournals, verifyInstalledAda } from '../apps/desktop/src/setup/install-recovery.ts';
import { activateDataProtection, dataSecurityState, prepareDataProtection } from '../apps/server/src/security/data-protection.ts';
import { readStoredFile, writeStoredFile } from '../packages/security/src/files.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { readConnection } from '../apps/desktop/src/connection.ts';
import { writeInstallation } from '../apps/desktop/src/installation.ts';
import { RuntimeReleases, type RuntimeMetadata, type RuntimeRelease } from '../apps/server/src/self-change/releases.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';

async function main() {
const argument = (name: string, fallback: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const workspace = resolve(process.cwd()), candidate = resolve(argument('package', 'release/Ada')), previous = resolve(argument('previous', 'artifacts/install-native/previous-schema23'));
const output = resolve(argument('output', 'artifacts/install-native/results.json'));
for (const path of [candidate, previous, output]) {
  const local = relative(workspace, path); if (!local || isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Use disposable package and report paths inside this workspace.');
}
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const root = await mkdtemp(join(tmpdir(), 'Ada native install recovery '));
const checks: unknown[] = [], children = new Set<ChildProcess>();
const processRunner = new WindowsProcess(join(candidate, 'resources/server/AdaJob.exe'));
async function command(engine: string, args: string[], data?: string, clientHost = false) {
  const result = await processRunner.run({ attempt: randomUUID(), executable: join(engine, clientHost ? 'resources/plugin-host/node.exe' : 'resources/server/node.exe'), arguments: args, cwd: engine, environment: processEnvironment(data) }, AbortSignal.timeout(180_000), async () => true);
  assert.equal(result.released, true, result.error); assert.equal(result.exitCode, 0, result.stderr || result.error); return result.stdout;
}
async function home(name: string, protect = true) {
  const data = join(root, name); await mkdir(data, { recursive: true });
  await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
  if (protect) { await prepareDataProtection(data, 'native installer fixture password'); await activateDataProtection(data); }
  return data;
}
function facts(data: string, add?: string) {
  const db = openDatabase(join(data, 'ada.sqlite'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS installer_native_fixture(value TEXT NOT NULL) STRICT');
    if (add) db.prepare('INSERT INTO installer_native_fixture VALUES(?)').run(add);
    const values = db.prepare('SELECT value FROM installer_native_fixture ORDER BY rowid').pluck().all();
    const attempts = db.prepare('SELECT count(*) FROM model_attempt').pluck().get(); assert.equal(attempts, 0, 'Installer checks must not invoke a model.');
    return { schema: db.pragma('user_version', { simple: true }), values, modelAttempts: attempts };
  } finally { db.close(); }
}
async function receipts(data: string, server: boolean) {
  const journal = (await installJournals(data)).filter(item => item.phase === 'confirmed').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; assert.ok(journal);
  const directory = join(data, 'setup-recovery', journal.id);
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop-ready.json'), 'utf8')).nonce, journal.nonce);
  if (server) { const proof = JSON.parse(await readFile(join(directory, 'server-ready.json'), 'utf8')); assert.equal(proof.nonce, journal.nonce); assert.equal(proof.schema, 24); assert.equal(proof.nativeStorage, true); }
  return journal;
}
async function stop(data: string) {
  try { await command(candidate, [join(candidate, 'resources/server/stop-server.cjs'), data]); }
  catch (error) { console.error('Disposable fixture shutdown failed:', error); throw error; }
}
async function waitConnection(data: string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) { try { return await readConnection(data); } catch { await delay(100); } }
  throw new Error(`Disposable local server did not become ready: ${data}`);
}
async function normalClient(data: string) {
  const input = join(data, 'desktop/input.json'), temporary = `${input}.${randomUUID()}.next`;
  const saved = await readStoredFile(input).then(bytes => JSON.parse(bytes.toString()) as Record<string, unknown>, error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, draft: '', outbox: [] };
    throw error;
  });
  await mkdir(dirname(input), { recursive: true });
  try {
    await writeStoredFile(temporary, Buffer.from(JSON.stringify({ ...saved, shortcut: 'Control+Alt+Shift+F9', autoHide: false,
      alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } })));
    await rename(temporary, input);
  } finally { await rm(temporary, { force: true }); }
  const target = join(data, 'app'), requestedAt = Date.now();
  const desktop = processRunner.start({ attempt: randomUUID(), executable: join(target, 'Ada.exe'), arguments: ['--background', '--mute-audio'],
    cwd: target, environment: processEnvironment(data), desktop: 'isolated' }, AbortSignal.timeout(180_000), async () => true);
  const close = async () => {
    desktop.cancel(); const result = await desktop.done;
    assert.equal(result.released, true, result.stderr || result.error);
    assert.equal(result.desktop?.mode, 'isolated');
  };
  try {
    await desktop.ready;
    const until = Date.now() + 90_000;
    while (Date.now() < until) {
      const outcome = desktop.snapshot();
      if (outcome.released) throw new Error(outcome.stderr || outcome.error || 'The normal fixture client exited before reporting readiness.');
      const status = await readFile(join(data, 'desktop/runtime-status.json'), 'utf8').then(text => JSON.parse(text) as { reference: unknown; pid: number; observedAt: string; error?: string }, error => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      });
      if (status && Date.parse(status.observedAt) >= requestedAt) {
        assert.equal(status.reference, null); assert.equal(status.error, undefined);
        assert.ok(Number.isSafeInteger(status.pid) && status.pid > 0); process.kill(status.pid, 0);
        return { status, close };
      }
      await delay(100);
    }
    throw new Error('The normal installed client did not report readiness in its disposable home.');
  } catch (error) { await close(); throw error; }
}
async function selectPackagedRuntime(data: string) {
  const id = randomUUID(), retained = join(data, 'runtime-releases', id);
  await cp(join(candidate, 'resources/server'), retained, { recursive: true });
  await cp(join(candidate, 'resources/app'), join(retained, 'desktop'), { recursive: true });
  await cp(join(candidate, 'resources/plugin-host'), join(retained, 'plugin-host'), { recursive: true });
  const metadata = JSON.parse(await readFile(join(retained, 'runtime.json'), 'utf8')) as RuntimeMetadata;
  const desktop = JSON.parse(await readFile(join(retained, 'desktop/desktop.json'), 'utf8'));
  metadata.desktop = { electron: desktop.electron, sourceHash: desktop.build.sourceHash, storageProtection: 1 };
  const files: RuntimeRelease['files'] = [];
  const inventory = async (folder = '') => {
    for (const entry of await readdir(join(retained, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await inventory(path);
      else { const bytes = await readFile(join(retained, path)); files.push({ path, bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') }); }
    }
  };
  await inventory(); files.sort((a, b) => a.path.localeCompare(b.path));
  const manifest: RuntimeRelease = { version: 1, id, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceHash: metadata.build.sourceHash,
    ...(metadata.build.commit ? { sourceCommit: metadata.build.commit } : {}), ...(metadata.composition ? { composition: metadata.composition } : {}), metadata, files };
  const bytes = JSON.stringify(manifest), reference = { id, hash: createHash('sha256').update(bytes).digest('hex') };
  await writeFile(join(retained, 'release.json'), bytes);
  await new RuntimeReleases(data).select(reference, null, randomUUID());
  for (const namespace of ['plugins', 'desktop-plugins'] as const) {
    const selections = new PluginSelections(data, reference.hash, namespace), state = await selections.read();
    await selections.rebindRelease(state.active.generation, { releaseDigest: reference.hash, buildCompositionDigest: state.active.buildCompositionDigest });
  }
  return reference;
}
let succeeded = false;
try {
  assert.equal(JSON.parse(await readFile(join(candidate, 'resources/server/runtime.json'), 'utf8')).schema, 24);
  assert.equal(JSON.parse(await readFile(join(previous, 'resources/server/runtime.json'), 'utf8')).schema, 23);

  console.log('Checking real client-only desktop startup without an installed server.');
  const client = await home('client-only', false);
  await installAda(candidate, client, () => {}, { client: true, server: false }); await receipts(client, false);
  await assert.rejects(readFile(join(client, 'app/resources/server/main.cjs')), { code: 'ENOENT' });
  await readFile(join(client, 'app/resources/plugin-host/builtin-inventory.json'));
  await mkdir(join(client, 'desktop'), { recursive: true });
  await writeFile(join(client, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'client-only local draft', outbox: [] }));
  await prepareDataProtection(client, 'native client-only encryption fixture password');
  await command(join(client, 'app'), [join(client, 'app/resources/plugin-host/data-protection-worker.cjs'), client], client, true);
  assert.equal((await dataSecurityState(client)).phase, 'encrypted');
  assert.equal(JSON.parse((await readStoredFile(join(client, 'desktop/input.json'))).toString()).draft, 'client-only local draft');
  assert.ok(!(await readFile(join(client, 'desktop/input.json'))).includes(Buffer.from('client-only local draft')));
  checks.push({ name: 'client-only', desktopReady: true, serverComponentAbsent: true, localPluginHost: true, localDraftEncryptedWithoutServer: true });

  console.log('Checking real standalone server manager startup.');
  const manager = await home('server-only'); await installAda(candidate, manager, () => {}, { client: false, server: true }); await receipts(manager, true);
  checks.push({ name: 'server-only-manager', desktopReady: true, suspendedHealth: true, ...facts(manager) });

  console.log('Checking real suspended server health and a same-schema update.');
  const same = await home('same-schema'); await installAda(candidate, same, () => {}); await receipts(same, true);
  facts(same, 'fact retained across same-schema update'); await installAda(candidate, same, () => {}); const sameJournal = await receipts(same, true);
  assert.deepEqual(facts(same).values, ['fact retained across same-schema update']); assert.equal(sameJournal.migration, undefined);
  checks.push({ name: 'same-schema', ...facts(same), defaultDesktopReady: true, suspendedHealth: true, protectedPreviousApp: sameJournal.backup });

  console.log('Checking real schema23 to24 evaluation and reverse on current facts after startup failure.');
  const migration = await home('schema-recovery'); await cp(previous, join(migration, 'app'), { recursive: true });
  await writeInstallation(migration, { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false } });
  await command(join(migration, 'app'), [join(migration, 'app/resources/server/engine-probe.cjs'), 'node', migration]);
  assert.equal(facts(migration, 'fact before migration').schema, 23);
  await assert.rejects(installAda(candidate, migration, () => {}, undefined, undefined, { verify: async journal => {
    await verifyInstalledAda(migration, journal); assert.equal(facts(migration, 'fact written by the new version').schema, 24); throw new Error('Synthetic failure after real native startup confirmation');
  } }), /Synthetic failure/);
  assert.equal(facts(migration).schema, 23); assert.deepEqual(facts(migration).values, ['fact before migration', 'fact written by the new version']);
  const recovery = (await installJournals(migration))[0]; assert.equal(recovery?.phase, 'restored'); assert.ok(recovery?.migration);
  const db = openDatabase(join(migration, 'ada.sqlite'), { readonly: true });
  try { assert.deepEqual(db.prepare('SELECT direction FROM ada_schema_receipt ORDER BY rowid').pluck().all(), ['forward', 'reverse']); } finally { db.close(); }
  await installAda(candidate, migration, () => {}); await receipts(migration, true); assert.equal(facts(migration).schema, 24);
  checks.push({ name: 'schema23-to24-and-reverse', currentFactsRetained: true, retrySucceeded: true, ...facts(migration) });

  console.log('Checking client-only update of an idle disposable local server.');
  const local = await home('retained-local'); await installAda(candidate, local, () => {});
  const serverBefore = await hash(join(local, 'app/resources/server/main.cjs'));
  const child = spawn(join(local, 'app/resources/server/node.exe'), [join(local, 'app/resources/server/main.cjs'), local], { cwd: join(local, 'app'), windowsHide: true, env: processEnvironment(local), stdio: 'ignore' });
  children.add(child); child.once('exit', () => children.delete(child));
  const before = await waitConnection(local);
  try {
    await installAda(candidate, local, () => {}, { client: true, server: false }); const after = await waitConnection(local), journal = await receipts(local, true);
    assert.notEqual(after.instanceId, before.instanceId); assert.equal(journal.wasRunning, true); assert.equal(journal.restartReady, true);
    assert.equal(await hash(join(local, 'app/resources/server/main.cjs')), serverBefore);
    checks.push({ name: 'client-only-retained-local-server', codeRetained: true, quiescedAndRestarted: true, ...facts(local) });
  } finally { await stop(local); }

  console.log('Checking a real adopted server runtime survives an independently installed client.');
  const adopted = await home('adopted-server-client-update'); await installAda(candidate, adopted, () => {});
  const reference = await selectPackagedRuntime(adopted);
  const adoptedChild = spawn(join(adopted, 'app/resources/server/node.exe'), [join(adopted, 'app/resources/server/main.cjs'), adopted], { cwd: join(adopted, 'app'), windowsHide: true, env: processEnvironment(adopted), stdio: 'ignore' });
  children.add(adoptedChild); adoptedChild.once('exit', () => children.delete(adoptedChild));
  await waitConnection(adopted);
  try {
    await installAda(candidate, adopted, () => {}, { client: true, server: false }); await receipts(adopted, true);
    const connection = await waitConnection(adopted);
    const response = await fetch(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` } });
    assert.equal(response.ok, true);
    const health = await response.json() as { instanceId: string; maintenance: boolean; runtimeFailed: boolean };
    assert.equal(health.maintenance, false); assert.equal(health.runtimeFailed, false);
    assert.deepEqual((await new RuntimeReleases(adopted).selection())?.current, reference);
    assert.deepEqual(JSON.parse(await readFile(join(adopted, 'desktop/runtime-installed.json'), 'utf8')).reference, reference);
    const selectionBefore = await readFile(join(adopted, 'runtime-releases/active.json'), 'utf8'); facts(adopted);
    // Installer confirmation uses a separate probe profile. This launch checks the real fixture home.
    const desktop = await normalClient(adopted);
    try {
      assert.equal(desktop.status.reference, null); assert.equal(desktop.status.error, undefined);
      const installedDigest = JSON.parse(await readFile(join(adopted, 'app/resources/app/desktop.json'), 'utf8')).build.sourceHash;
      const desktopState = await new PluginSelections(adopted, installedDigest, 'desktop-plugins').read();
      assert.equal(desktopState.active.releaseDigest, installedDigest);
      assert.equal((await new PluginSelections(adopted, reference.hash).read()).active.releaseDigest, reference.hash);
      assert.notEqual(installedDigest, reference.hash);
      const after = await waitConnection(adopted); assert.equal(after.instanceId, connection.instanceId);
      const afterResponse = await fetch(`http://127.0.0.1:${after.port}/v1/health`, { headers: { Authorization: `Bearer ${after.token}` } });
      assert.equal(afterResponse.ok, true);
      const afterHealth = await afterResponse.json() as typeof health;
      assert.equal(afterHealth.instanceId, health.instanceId); assert.equal(afterHealth.maintenance, false); assert.equal(afterHealth.runtimeFailed, false);
      assert.equal(await readFile(join(adopted, 'runtime-releases/active.json'), 'utf8'), selectionBefore);
    } finally { await desktop.close(); }
    checks.push({ name: 'client-only-adopted-server-runtime', selectedServerRetained: true, actualInstalledClientReady: true,
      normalProfileTested: true, isolatedClientReleased: true, independentPluginDigests: true, unchangedRunningServer: true, ...facts(adopted) });
  } finally { await stop(adopted); }

  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify({ passed: true, candidate, previous, modelInference: false, ownerProcessesTouched: false, checks }, null, 2));
  succeeded = true; console.log(JSON.stringify({ passed: true, checks: checks.length, report: output }));
} catch (error) {
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify({ passed: false, candidate, previous, retainedFixture: root, error: error instanceof Error ? error.stack : String(error), checks }, null, 2)); throw error;
} finally {
  for (const child of children) child.kill();
  if (succeeded) await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  else console.error(`Retained disposable fixture: ${root}`);
}
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
