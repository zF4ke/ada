import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installAda } from '../apps/desktop/src/setup/install.ts';
import { installJournals, protectedInstallBackups, recoverInstall, assertInstallAvailable, installerBootstrapGate, saveInstallJournal, prepareInstallJournal, restartInstalledServer, type InstallRecoveryHooks } from '../apps/desktop/src/setup/install-recovery.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { readInstallation, writeInstallation } from '../apps/desktop/src/installation.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import { RuntimeReleases } from '../apps/server/src/self-change/releases.ts';
import { createHash, randomUUID } from 'node:crypto';

const noRuntime: InstallRecoveryHooks = { worker: false, runningDesktop: async () => false, stop: async () => {}, verify: async () => {}, restart: async () => {} };
async function copyRecoveryWorker(destination: string) {
  const local = join(__dirname, 'install-recovery-worker.cjs');
  await copyFile(await stat(local).then(() => local, () => join(__dirname, '../server/install-recovery-worker.cjs')), destination);
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada install recovery ')), data = join(root, 'owner'), source = join(root, 'candidate');
  for (const home of [source, join(data, 'app')]) {
    await mkdir(join(home, 'resources/server'), { recursive: true }); await mkdir(join(home, 'resources/app'), { recursive: true });
    await writeFile(join(home, 'Ada.exe'), home === source ? 'candidate executable' : 'previous executable');
    await writeFile(join(home, 'resources/server/runtime.json'), JSON.stringify({ schema: 18, build: { sourceHash: home === source ? 'b'.repeat(64) : 'a'.repeat(64), version: '0.15.11' } }));
    await writeFile(join(home, 'resources/app/desktop.json'), JSON.stringify({ electron: '44.4.5', build: { sourceHash: home === source ? 'b'.repeat(64) : 'a'.repeat(64), version: '0.15.11' } }));
    await writeFile(join(home, 'resources/app/desktop-entry.cjs'), home === source ? 'candidate client' : 'previous client');
    await writeFile(join(home, 'resources/server/main.cjs'), home === source ? 'candidate server' : 'previous server');
    await writeFile(join(home, 'resources/server/node.exe'), 'fixture node');
  }
  await writeInstallation(data, { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false } });
  for (const namespace of ['plugins', 'desktop-plugins'] as const) await new PluginSelections(data, 'a'.repeat(64), namespace).initializeIfAbsent([]);
  await writeFile(join(data, 'owner-facts.txt'), 'fact before install');
  return { root, source, data };
}
const crash = process.argv.indexOf('--crash-install');
const ownedCrash = process.argv.indexOf('--owned-crash-install');
if (crash !== -1) {
  const [source, data, where] = process.argv.slice(crash + 1);
  void installAda(source!, data!, () => {}, undefined, undefined, { ...noRuntime, point: async name => { if (name === where) process.exit(88); } }).then(() => process.exit(0), error => { console.error(error); process.exit(89); });
} else if (ownedCrash !== -1) {
  const [source, data] = process.argv.slice(ownedCrash + 1);
  void installAda(source!, data!, () => {}, undefined, undefined, { ...noRuntime, worker: undefined, point: async name => { if (name === 'after-app-rename') process.exit(88); } }).then(() => process.exit(0), error => { console.error(error); process.exit(89); });
} else {
  for (const failure of ['after-backup-rename', 'after-app-rename', 'after-metadata:engine-releases/installed.json', 'after-metadata', 'after-plugin-plugins', 'after-plugin-desktop-plugins', 'before-confirmation']) test(`installer recovers a process crash at ${failure} without replacing current facts`, async () => {
    const item = await fixture();
    try {
      const before = await Promise.all(['plugins', 'desktop-plugins'].map(async namespace => JSON.parse(await readFile(join(item.data, namespace, 'selection.json'), 'utf8'))));
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--crash-install', item.source, item.data, failure], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      const [journal] = await installJournals(item.data); assert.ok(journal);
      await assert.rejects(assertInstallAvailable(item.data), /unfinished recovery/);
      assert.ok((await protectedInstallBackups(item.data)).has(journal.backup.toLowerCase()));
      await writeFile(join(item.data, 'owner-facts.txt'), 'fact written after crash');
      await recoverInstall(item.data, journal.id, noRuntime);
      await recoverInstall(item.data, journal.id, noRuntime);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      assert.equal(await readFile(join(item.data, 'owner-facts.txt'), 'utf8'), 'fact written after crash');
      assert.equal((await readInstallation(item.data)).serverPaused, undefined);
      for (const [index, namespace] of ['plugins', 'desktop-plugins'].entries()) {
        const state = JSON.parse(await readFile(join(item.data, namespace!, 'selection.json'), 'utf8'));
        assert.equal(state.active.releaseDigest, before[index].active.releaseDigest);
        assert.deepEqual(state.active.packages, before[index].active.packages);
        assert.ok(state.active.generation >= before[index].active.generation);
      }
      await assertInstallAvailable(item.data);
    } finally { await rm(item.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  });

  test('client-only update stops and preserves the installed local server before replacing the shared app directory', async () => {
    const item = await fixture(); let stopped = 0;
    try {
      const result = await installAda(item.source, item.data, () => {}, { client: true, server: false }, undefined, { ...noRuntime, stop: async journal => {
        stopped++; assert.equal(journal.phase, 'quiescing'); assert.equal((await readInstallation(item.data)).serverPaused, true);
        assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      } });
      assert.equal(stopped, 1); assert.equal(await readFile(join(result.target, 'resources/server/main.cjs'), 'utf8'), 'previous server');
      assert.equal(await readFile(join(result.target, 'resources/app/desktop-entry.cjs'), 'utf8'), 'candidate client');
      assert.equal(result.retainBackup, true); assert.ok(result.backup);
      assert.ok((await protectedInstallBackups(item.data)).has(result.backup.toLowerCase()));
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('client-only home with a remote connection never stops or starts that server', async () => {
    const item = await fixture(); let stops = 0, starts = 0;
    try {
      await writeInstallation(item.data, { version: 1, components: { client: true, server: false }, startup: { clientAtLogin: false, serverAtLogin: false } });
      await writeFile(join(item.data, 'connection.json'), JSON.stringify({ host: 'remote.example', port: 1234, pid: process.pid, token: 'remote token' }));
      await installAda(item.source, item.data, () => {}, { client: true, server: false }, undefined, { ...noRuntime, stop: async () => { stops++; }, restart: async journal => { if (journal.wasRunning) starts++; } });
      assert.equal(stops, 0); assert.equal(starts, 0);
      assert.equal(JSON.parse(await readFile(join(item.data, 'connection.json'), 'utf8')).host, 'remote.example');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('generation change after shutdown prevents app swap and leaves the new selection for review', async () => {
    const item = await fixture();
    try {
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, { ...noRuntime, point: async name => {
        if (name === 'after-stop') await new PluginSelections(item.data, 'a'.repeat(64)).rebindRelease(1, { releaseDigest: 'c'.repeat(64), buildCompositionDigest: null });
      } }), /changed|Recovery is stopped/);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      assert.equal((await new PluginSelections(item.data, 'a'.repeat(64)).read()).active.releaseDigest, 'c'.repeat(64));
      assert.equal((await installJournals(item.data))[0]?.phase, 'blocked');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('failed health confirmation restores prior code, metadata and both selections', async () => {
    const item = await fixture();
    try {
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, { ...noRuntime, verify: async () => {
        await writeFile(join(item.data, 'owner-facts.txt'), 'new facts survive failed health'); throw new Error('synthetic health failure');
      } }), /synthetic health failure/);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      assert.equal(await readFile(join(item.data, 'owner-facts.txt'), 'utf8'), 'new facts survive failed health');
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
      await assert.rejects(stat(join(item.data, 'engine-releases/installed.json')), { code: 'ENOENT' });
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('a client update refuses missing installed server files without contacting a remote connection', async () => {
    const item = await fixture(); let contacted = false;
    try {
      await rm(join(item.data, 'app/resources/server/node.exe'));
      await assert.rejects(installAda(item.source, item.data, () => {}, { client: true, server: false }, undefined, { ...noRuntime, stop: async () => { contacted = true; } }), /local server is incomplete/);
      assert.equal(contacted, false); assert.deepEqual(await installJournals(item.data), []);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('a partial app directory without Ada.exe is backed up and restored after a failed repair', async () => {
    const item = await fixture();
    try {
      await rm(join(item.data, 'app/Ada.exe'));
      await writeFile(join(item.data, 'app/repair-input.txt'), 'retain this incomplete app');
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, { ...noRuntime, verify: async () => { throw new Error('repair confirmation failed'); } }), /repair confirmation failed/);
      await assert.rejects(stat(join(item.data, 'app/Ada.exe')), { code: 'ENOENT' });
      assert.equal(await readFile(join(item.data, 'app/repair-input.txt'), 'utf8'), 'retain this incomplete app');
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('HTTP health cannot confirm a restarted server that explicitly reports runtime failure', async () => {
    const item = await fixture();
    try {
      const target = join(item.data, 'app');
      await copyFile(process.execPath, join(target, 'resources/server/node.exe'));
      await writeFile(join(target, 'resources/server/main.cjs'), `const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),data=process.argv[2];
        const server=http.createServer((request,response)=>{response.setHeader('Content-Type','application/json');
          if(request.url==='/stop'){response.end('{}');setTimeout(()=>process.exit(0),50);}else response.end(JSON.stringify({instanceId:'failed-startup-fixture',maintenance:true,runtimeFailed:true}));});
        server.listen(0,'127.0.0.1',()=>fs.writeFileSync(path.join(data,'connection.json'),JSON.stringify({version:1,pid:process.pid,port:server.address().port,token:'a'.repeat(64),instanceId:'failed-startup-fixture'})));`);
      const journal = await prepareInstallJournal(item.data, { source: item.source, target, staging: join(item.data, `app.setup-${process.pid}-${randomUUID()}`), previous: true, updates: { client: true, server: true }, components: { client: true, server: true }, installation: await readInstallation(item.data), wasRunning: true });
      journal.phase = 'confirming'; await saveInstallJournal(item.data, journal);
      await assert.rejects(restartInstalledServer(item.data, journal), /reported a runtime failure/);
      assert.notEqual((await installJournals(item.data))[0]?.restartReady, true);
    } finally {
      const connection = await readFile(join(item.data, 'connection.json'), 'utf8').then(JSON.parse, () => undefined);
      if (connection) { await fetch(`http://127.0.0.1:${connection.port}/stop`); await new Promise(resolve => setTimeout(resolve, 200)); }
      await rm(item.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('client-only qualification follows the retained adopted server runtime and preserves its pointer on failure', async () => {
    const item = await fixture();
    try {
      const commit = 'a'.repeat(40), id = randomUUID(), runtime = join(item.data, 'runtime-releases', id), payload = 'sealed adopted server';
      await mkdir(runtime, { recursive: true }); await writeFile(join(runtime, 'runtime-entry.cjs'), payload);
      const manifest = { version: 1, id, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceCommit: commit, sourceHash: 'a'.repeat(64),
        metadata: { protocol: 1, schema: 18, build: { version: '0.15.11', commit, sourceHash: 'a'.repeat(64), node: process.version } },
        files: [{ path: 'runtime-entry.cjs', bytes: Buffer.byteLength(payload), hash: createHash('sha256').update(payload).digest('hex') }] };
      await writeFile(join(runtime, 'release.json'), JSON.stringify(manifest));
      const reference = { id, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') }, releases = new RuntimeReleases(item.data);
      await releases.select(reference, null, randomUUID());
      const before = await readFile(join(item.data, 'runtime-releases/active.json'), 'utf8');
      const metadata = JSON.parse(await readFile(join(item.source, 'resources/server/runtime.json'), 'utf8'));
      await writeFile(join(item.source, 'resources/server/runtime.json'), JSON.stringify({ ...metadata, build: { ...metadata.build, commit } }));
      await writeFile(join(item.source, 'resources/server/source-integration.json'), JSON.stringify({ version: 1, buildCommit: commit, supportedCommits: [commit] }));
      await assert.rejects(installAda(item.source, item.data, () => {}, { client: true, server: false }, undefined, { ...noRuntime, verify: async journal => {
        assert.equal(journal.serverRuntime, runtime); throw new Error('failed client qualification');
      } }), /failed client qualification/);
      assert.equal(await readFile(join(item.data, 'runtime-releases/active.json'), 'utf8'), before);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      await assert.rejects(stat(join(item.data, 'desktop/runtime-installed.json')), { code: 'ENOENT' });
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('recovery resumes after the first namespace restore committed before its journal phase advanced', async () => {
    const item = await fixture();
    try {
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--crash-install', item.source, item.data, 'before-confirmation'], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      const [journal] = await installJournals(item.data); assert.ok(journal);
      const original = journal.plugins?.namespaces.find(item => item.namespace === 'desktop-plugins'); assert.ok(original);
      const desktop = new PluginSelections(item.data, 'b'.repeat(64), 'desktop-plugins'); await desktop.restoreExact(original.state.active, 2);
      await recoverInstall(item.data, journal.id, noRuntime);
      assert.equal((await desktop.read()).active.generation, 3);
      assert.equal((await new PluginSelections(item.data, 'a'.repeat(64)).read()).active.generation, 3);
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('unexpected metadata prevents every namespace rollback and keeps all code for review', async () => {
    const item = await fixture();
    try {
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--crash-install', item.source, item.data, 'before-confirmation'], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      const [journal] = await installJournals(item.data); assert.ok(journal);
      await writeFile(join(item.data, 'engine-releases/installed.json'), 'changed outside Setup');
      await assert.rejects(recoverInstall(item.data, journal.id, noRuntime), /metadata changed outside/);
      for (const namespace of ['plugins', 'desktop-plugins'] as const) assert.equal((await new PluginSelections(item.data, 'b'.repeat(64), namespace).read()).active.generation, 2);
      assert.equal(await readFile(join(journal.target, 'Ada.exe'), 'utf8'), 'candidate executable');
      assert.equal(await readFile(join(journal.backup, 'Ada.exe'), 'utf8'), 'previous executable');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('bootstrap clears a dead preparation before a recovery worker was cached', async () => {
    const item = await fixture();
    try {
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--crash-install', item.source, item.data, 'before-stop'], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      assert.equal((await installJournals(item.data))[0]?.phase, 'prepared');
      assert.equal(await installerBootstrapGate(item.data), false);
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('a reused live PID cannot impersonate the Setup process recorded before a crash', async () => {
    const item = await fixture();
    try {
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--crash-install', item.source, item.data, 'before-stop'], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      const [journal] = await installJournals(item.data); assert.ok(journal);
      journal.owner = process.pid;
      journal.backup = join(item.data, `app.previous-${process.pid}-${journal.id}`);
      journal.staging = join(item.data, `app.setup-${process.pid}-${randomUUID()}`);
      journal.ownerIdentity = { executable: process.execPath, creation: '100000000000000000' };
      await saveInstallJournal(item.data, journal);
      assert.equal(await installerBootstrapGate(item.data), false);
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  for (const failure of ['after-plugin-plugins', 'after-plugin-desktop-plugins']) test(`first-run namespace initialization restores absence after ${failure}`, async () => {
    const item = await fixture();
    try {
      for (const namespace of ['plugins', 'desktop-plugins']) await rm(join(item.data, namespace, 'selection.json'));
      const body = { format: 1, upstream: { commit: 'a'.repeat(40), sourceHash: 'b'.repeat(64) }, packages: [], order: [], patches: [], dependencyLockDigest: 'b'.repeat(64), generatedSourceDigest: 'b'.repeat(64), pluginApi: 1, clientContract: 'desktop-v1', serverContract: 'server-v1' };
      const composition = { ...body, digest: digest(canonical(body)) };
      for (const path of ['resources/server/runtime.json', 'resources/app/desktop.json']) {
        const artifact = JSON.parse(await readFile(join(item.source, path), 'utf8')); await writeFile(join(item.source, path), JSON.stringify({ ...artifact, composition }));
      }
      await writeFile(join(item.source, 'resources/server/builtin-inventory.json'), JSON.stringify({ format: 1, releaseDigest: 'b'.repeat(64), packages: [] }));
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, { ...noRuntime, point: async name => { if (name === failure) throw new Error('bootstrap CAS crash'); } }), /bootstrap CAS crash/);
      for (const namespace of ['plugins', 'desktop-plugins']) await assert.rejects(stat(join(item.data, namespace, 'selection.json')), { code: 'ENOENT' });
      const [journal] = await installJournals(item.data); assert.equal(journal?.phase, 'restored');
      assert.deepEqual(journal?.namespaceSnapshots.map(item => item.before), [null, null]);
    } finally { await rm(item.root, { recursive: true, force: true }); }
  });

  test('schema failure reverses the current database through retained candidate code after the installer source disappears', async () => {
    const item = await fixture();
    try {
      await copyFile(process.execPath, join(item.source, 'resources/server/node.exe'));
      await copyFile(join(__dirname, 'AdaJob.exe'), join(item.source, 'resources/server/AdaJob.exe'));
      await copyRecoveryWorker(join(item.source, 'resources/server/install-recovery-worker.cjs'));
      await writeFile(join(item.source, 'resources/server/stop-server.cjs'), 'process.exit(0)');
      const artifact = JSON.parse(await readFile(join(item.source, 'resources/server/runtime.json'), 'utf8'));
      await writeFile(join(item.source, 'resources/server/runtime.json'), JSON.stringify({ ...artifact, schema: 19 }));
      await writeFile(join(item.data, 'ada.sqlite'), 'disposable database fixture');
      await writeFile(join(item.source, 'resources/server/schema-change.json'), JSON.stringify({ version: 1, from: 18, to: 19, forward: ['CREATE TABLE fixture(id)'], reverse: ['DROP TABLE fixture'] }));
      await writeFile(join(item.source, 'resources/server/schema-worker.cjs'), `const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
        const [directory,planPath,direction,handoff,mode,raw]=process.argv.slice(2),options=JSON.parse(raw),plan=JSON.parse(fs.readFileSync(planPath));
        for(const root of [options.lower,options.higher])fs.statSync(path.join(root,'resources/server/runtime.json'));
        const data=mode==='evaluate'?path.dirname(directory):directory,migration=crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        fs.appendFileSync(path.join(data,'schema-trace.jsonl'),JSON.stringify({mode,direction,lower:options.lower,higher:options.higher})+'\\n');
        console.log(JSON.stringify(mode==='evaluate'?{migration,direction,fromSchema:'a'.repeat(64),toSchema:'b'.repeat(64)}:{migration,direction}));`);
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, { ...noRuntime, worker: undefined, verify: async () => {
        await writeFile(join(item.data, 'owner-facts.txt'), 'facts retained after the forward schema change'); await rm(item.source, { recursive: true, force: true }); throw new Error('candidate health failed');
      } }), /candidate health failed/);
      const trace = (await readFile(join(item.data, 'schema-trace.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
      assert.deepEqual(trace.map(item => [item.mode, item.direction]), [['evaluate', 'forward'], ['ensure', 'forward'], ['ensure', 'reverse']]);
      assert.match(trace[2].higher, /app\.failed-/); assert.match(trace[2].lower, /app\.previous-/);
      assert.equal(await readFile(join(item.data, 'owner-facts.txt'), 'utf8'), 'facts retained after the forward schema change');
      assert.equal(await readFile(join(item.data, 'ada.sqlite'), 'utf8'), 'disposable database fixture');
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
    } finally { await rm(item.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
  });

  test('independent cached recovery worker restores the app after Setup exits during the swap', async () => {
    const item = await fixture();
    try {
      await copyFile(process.execPath, join(item.source, 'resources/server/node.exe'));
      await copyFile(join(__dirname, 'AdaJob.exe'), join(item.source, 'resources/server/AdaJob.exe'));
      await copyRecoveryWorker(join(item.source, 'resources/server/install-recovery-worker.cjs'));
      await writeFile(join(item.source, 'resources/server/stop-server.cjs'), 'process.exit(0)');
      await assert.rejects(promisify(execFile)(process.execPath, [__filename, '--owned-crash-install', item.source, item.data], { windowsHide: true, timeout: 30_000 }), error => (error as { code?: number }).code === 88);
      const until = Date.now() + 10_000;
      while ((await installJournals(item.data))[0]?.phase !== 'restored' && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
      const [journal] = await installJournals(item.data); assert.equal(journal?.phase, 'restored', journal?.error);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      await stat(join(item.data, 'setup-recovery', journal!.id, 'node.exe'));
      await stat(join(item.data, `app.failed-${journal!.id}`, 'Ada.exe'));
    } finally { await rm(item.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); }
  });

  test('a Windows lock on the app directory refuses the swap and preserves the working install', async () => {
    const item = await fixture();
    const locked = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::Out.WriteLine('locked'); [Console]::In.ReadLine() | Out-Null"], { cwd: join(item.data, 'app'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    try {
      await new Promise<void>((resolve, reject) => { locked.once('error', reject); locked.stdout.once('data', () => resolve()); });
      await assert.rejects(installAda(item.source, item.data, () => {}, undefined, undefined, noRuntime), /EPERM|EACCES|EBUSY|operation not permitted|access|busy/i);
      assert.equal(await readFile(join(item.data, 'app/Ada.exe'), 'utf8'), 'previous executable');
      assert.equal((await installJournals(item.data))[0]?.phase, 'restored');
    } finally {
      const closed = new Promise(resolve => locked.once('close', resolve)); locked.stdin.end('\n'); await closed;
      await rm(item.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
}
