import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, relative, sep } from 'node:path';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { buildIdentity } from '../apps/server/src/build-identity.ts';
import { ensureDevelopment } from '../apps/server/src/self-change/development.ts';
import { sourceCheckout } from '../apps/server/src/self-change/source-checkout.ts';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { EnginePackages } from '../apps/server/src/self-change/engine-packages.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import { coordinatorPresent } from '../apps/server/src/self-change/engine-handoff.ts';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { installAda } from '../apps/desktop/src/setup/install.ts';
import type { Connection } from '../packages/protocol/src/index.ts';

const execute = promisify(execFile), signal = new AbortController().signal, authorize = async () => true;
const delay = (ms: number) => new Promise(done => setTimeout(done, ms));
const parameter = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const previousPath = process.env.PATH;
type Phase = { phase: number; candidate: string; qualifiedCommit: string; baseCommit: string; release: { id: string; hash: string }; port: number; ownerText: string; adoptedServerPid: number; adoptedDesktopPid: number };
function fixtureRoot(root: string) {
  assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada installed self-change '));
}
async function wait<T>(read: () => Promise<T | null | false>, detail: string): Promise<T> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(100); }
  throw new Error(`Installed self-change acceptance timed out. ${detail}`);
}
async function freePort() {
  const server = createServer(); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as import('node:net').AddressInfo).port; await new Promise<void>(done => server.close(() => done())); return port;
}
async function connection(data: string) {
  try {
    const value = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')) as Connection;
    const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: AbortSignal.timeout(1000) });
    return response.ok ? value : null;
  } catch { return null; }
}
async function request(data: string, path: string, body?: unknown) {
  const current = await wait(() => connection(data), 'Server connection.');
  const response = await fetch(`http://127.0.0.1:${current.port}${path}`, { headers: { Authorization: `Bearer ${current.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, await response.clone().text()); return response.json();
}
async function stopOwned(root: string, pid: number) {
  fixtureRoot(root);
  const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | Select-Object ExecutablePath | ConvertTo-Json -Compress`], { windowsHide: true });
  if (!output.stdout.trim()) return;
  const identity = JSON.parse(output.stdout) as { ExecutablePath?: string };
  const local = identity.ExecutablePath ? relative(root, identity.ExecutablePath) : '';
  assert.ok(local && !isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`), 'Only executables inside this fixture can be stopped.');
  await execute(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
}
async function stopRuntime(root: string, data: string) {
  const state = new EngineState(data), desktop = await state.read<{ pid: number }>(join(state.root, 'desktop-status.json'));
  if (desktop?.pid) await stopOwned(root, desktop.pid);
  const current = await connection(data);
  if (current) await request(data, '/v1/shutdown', { confirm: true });
  await wait(async () => !await coordinatorPresent(data), 'Fixture shutdown.');
}
async function runPhase(root: string, phase: number): Promise<Phase> {
  fixtureRoot(root);
  const data = join(root, 'owner'), app = join(data, 'app'), state = new EngineState(data);
  const runtime = JSON.parse(await readFile(join(app, 'resources/server/runtime.json'), 'utf8'));
  assert.equal(runtime.build.sourceHash, buildIdentity.sourceHash, 'Run the harness compiled with this installed source, not an older development build.');
  assert.equal(runtime.build.commit, buildIdentity.commit);
  const runner = new WindowsProcess(join(app, 'resources/server/AdaJob.exe'), 20 * 1024 * 1024);
  const checkout = await ensureDevelopment(data, runner), empty = join(root, 'empty'); await mkdir(empty, { recursive: true });
  assert.equal(await sourceCheckout(data, {}, empty), checkout);
  const environment = { ...processEnvironment(data), ADA_DATA_DIR: data, npm_config_cache: join(root, 'npm-cache'), ELECTRON_CACHE: join(root, 'electron-cache'), PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' };
  const node = join(data, 'development/toolchain/node.exe'), npm = join(data, 'development/toolchain/node_modules/npm/bin/npm-cli.js');
  const command = async (cwd: string, args: string[]) => {
    const result = await runner.run({ attempt: randomUUID(), executable: node, arguments: args, cwd, environment }, signal, authorize, (channel, text) => { if (channel === 'stderr') process.stderr.write(text); });
    assert.equal(result.released, true, result.error); assert.equal(result.exitCode, 0, result.stderr || result.stdout); return result.stdout.trim();
  };
  console.log(`Phase ${phase}: preparing locked dependencies using managed Node/npm.`);
  await command(checkout, [join(checkout, 'scripts/install-dependencies.mjs'), '--reuse']);
  const task = randomUUID(), files = new WorkspaceFiles(join(data, 'workspaces', task)); await files.initialize();
  const marker = `installed-acceptance-${phase}`, placeholder = `Message Ada acceptance ${phase}…`, port = await freePort();
  const evaluatorTemplate = await readFile(join(checkout, 'scripts/test-installed-self-change-evaluator.mjs'), 'utf8');
  const evaluator = evaluatorTemplate.replace('__ADA_ACCEPTANCE_EXPECTED__', JSON.stringify({ marker, placeholder }));
  const saved = await files.write('evaluate.mjs', evaluator, null, signal);
  const candidates = new ChangeCandidates(data, runner, runtime.build.commit), proposalId = randomUUID();
  const prepared = await candidates.create(task, proposalId, { repository: checkout, benefit: 'Verify a real installed desktop and server change.',
    affectedBehavior: ['Native composer placeholder', 'Authenticated server health response'], uncertainty: 'Disposable acceptance changes, no model inference or owner runtime.',
    evaluator: { path: 'evaluate.mjs', hash: saved.hash }, criteria: [
      { id: 'native-build', description: 'The full server and desktop build from the exact candidate.', required: true },
      { id: 'desktop-change', description: 'The native desktop renders the expected placeholder.', required: true },
      { id: 'server-change', description: 'The running authenticated server returns the expected marker.', required: true },
    ] }, signal, authorize);
  assert.equal(prepared.proposal.baselineCommit, runtime.build.commit);
  for (const side of [prepared.baseline, prepared.candidate]) await cp(join(checkout, 'node_modules'), join(side, 'node_modules'), { recursive: true, dereference: true });
  for (const side of [prepared.baseline, prepared.candidate]) await command(side, [join(side, 'scripts/install-dependencies.mjs'), '--reuse']);
  console.log(`Phase ${phase}: comparing fixed native evaluator with baseline and candidate.`);
  const baseline = await candidates.evaluate(proposalId, randomUUID(), 'baseline', signal, authorize);
  assert.equal(baseline.outcome, 'failed', JSON.stringify(baseline));
  assert.equal(baseline.checks.find(check => check.id === 'native-build')?.passed, true, JSON.stringify(baseline));
  assert.ok(baseline.artifacts.some(artifact => artifact.name === 'native-observation'), 'The baseline must observe the native desktop, not fail because observation was unavailable.');
  const renderer = join(prepared.candidate, 'apps/desktop/src/renderer/main.tsx');
  const oldRenderer = await readFile(renderer, 'utf8'); assert.match(oldRenderer, /placeholder="Message Ada[^"\r\n]*"/);
  await writeFile(renderer, oldRenderer.replace(/placeholder="Message Ada[^"\r\n]*"/, `placeholder="${placeholder}"`));
  const http = join(prepared.candidate, 'apps/server/src/http.ts'), oldHttp = await readFile(http, 'utf8');
  assert.ok(oldHttp.includes("features: ['models', 'tasks', 'interpretation']"));
  const withoutMarker = oldHttp.replace(/selfChangeAcceptance: 'installed-acceptance-\d+', /, '');
  await writeFile(http, withoutMarker.replace("features: ['models', 'tasks', 'interpretation']", `selfChangeAcceptance: '${marker}', features: ['models', 'tasks', 'interpretation']`));
  const bootstrap = join(prepared.candidate, 'apps/desktop/src/bootstrap.ts'), oldBootstrap = await readFile(bootstrap, 'utf8');
  const noDebugFixture = oldBootstrap.replace(/\n\/\/ Isolated acceptance observation\.\napp\.commandLine\.appendSwitch\('remote-debugging-port', '\d+'\);\n/, '\n');
  await writeFile(bootstrap, noDebugFixture.replace("const isSetup =", `// Isolated acceptance observation.\napp.commandLine.appendSwitch('remote-debugging-port', '${port}');\n\nconst isSetup =`));
  const candidate = await candidates.evaluate(proposalId, randomUUID(), 'candidate', signal, authorize);
  assert.equal(candidate.outcome, 'passed', JSON.stringify(candidate));
  const qualified = await candidates.qualify(proposalId, signal, authorize);
  // Rebuilding after qualification stamps the new installed source commit.
  console.log(`Phase ${phase}: packaging the qualified source ${qualified.sourceCommit}.`);
  await command(prepared.candidate, [npm, 'run', 'package']);
  const packaged = join(prepared.candidate, 'release/Ada');
  assert.equal(JSON.parse(await readFile(join(packaged, 'resources/server/runtime.json'), 'utf8')).build.commit, qualified.sourceCommit);
  const staged = await new EnginePackages(data, runner).stage(proposalId, randomUUID(), 'release/Ada', signal, authorize);
  const selectedPackage = (await new EnginePackages(data).verify(staged)).root;
  const installedServer = spawn(join(app, 'resources/server/node.exe'), [join(app, 'resources/server/main.cjs'), data], { env: processEnvironment(data), windowsHide: true, stdio: 'ignore' });
  await wait(() => connection(data), 'Initial installed server.');
  if (phase > 1) assert.match(JSON.stringify(await request(data, '/v1/conversation')), /Owner evidence retained through installed change phase 1/);
  const ownerText = `Owner evidence retained through installed change phase ${phase}.`;
  await request(data, '/v1/input', { version: 1, conversationId: 'main', commandId: randomUUID(), content: ownerText });
  const { _electron, chromium } = createRequire(join(checkout, 'package.json'))('playwright') as typeof import('playwright');
  const desktop = await _electron.launch({ executablePath: join(app, 'Ada.exe'), env: { ...processEnvironment(data), ADA_DATA_DIR: data } });
  let desktopHandedOff = false;
  try {
    await desktop.firstWindow();
    const page = await wait(async () => desktop.windows().find(value => value.url() === 'ada://app/index.html') ?? null, 'Initial installed composer document.');
    await page.locator('#input').waitFor({ state: 'attached', timeout: 30_000 });
    const originalPid = desktop.process().pid;
    const expected = (await state.selection())?.current ?? null, requestId = randomUUID();
    console.log(`Phase ${phase}: adopting through the real coordinator and open desktop handoff.`);
    await state.request({ id: requestId, taskId: null, target: staged, expected, mode: 'adopt', reason: 'Isolated installed full-source acceptance.', createdAt: new Date().toISOString() });
    const handoff = await wait(async () => {
      const rejected = await state.read<{ error: string }>(state.path(requestId, 'rejected.json')); if (rejected) throw new Error(rejected.error);
      return (await state.handoffs()).find(value => value.request.id === requestId && ['failed', 'committed'].includes(value.phase)) ?? null;
    }, 'Committed native engine handoff.');
    assert.equal(handoff.phase, 'committed', handoff.error); assert.ok(handoff.desktopPid, 'An open desktop must participate in the readiness gate.');
    desktopHandedOff = true;
    const adopted = await wait(() => connection(data), 'Adopted server.');
    assert.notEqual(adopted.pid, installedServer.pid);
    const desktopState = await wait(async () => { const value = await state.read<{ pid: number; reference?: { id: string; hash: string } }>(join(state.root, 'desktop-status.json')); return value?.reference?.id === staged.id ? value : null; }, 'Adopted native desktop.');
    assert.notEqual(desktopState.pid, originalPid);
    assert.equal(desktopState.reference?.id, staged.id); assert.equal(desktopState.reference?.hash, staged.hash);
    await wait(async () => fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then(value => value.ok, () => false), 'Isolated adopted Electron observation.');
    const observed = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    try {
      const nativePage = await wait(async () => observed.contexts().flatMap(context => context.pages()).find(value => value.url() === 'ada://app/index.html') ?? null, 'Adopted renderer document.');
      assert.equal(await nativePage.locator('#input').getAttribute('placeholder'), placeholder);
      const health = await request(data, '/v1/health'); assert.equal(health.selfChangeAcceptance, marker);
      await mkdir(join(root, 'screenshots'), { recursive: true }); await nativePage.screenshot({ path: join(root, 'screenshots', `adopted-${phase}.png`) });
      assert.match(JSON.stringify(await request(data, '/v1/conversation')), new RegExp(ownerText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    } finally { await observed.close(); }
    return { phase, candidate: prepared.candidate, qualifiedCommit: qualified.sourceCommit, baseCommit: prepared.proposal.baselineCommit,
      release: { id: staged.id, hash: staged.hash }, port, ownerText, adoptedServerPid: adopted.pid, adoptedDesktopPid: desktopState.pid };
  } finally {
    if (!desktopHandedOff && desktop.process().exitCode === null && desktop.process().signalCode === null) await desktop.close().catch(() => {});
    await stopRuntime(root, data); installedServer.kill();
    assert.ok(selectedPackage.startsWith(root));
  }
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This acceptance harness requires native Windows x64.');
  const windows = process.env.SystemRoot ?? 'C:/Windows';
  process.env.PATH = [join(windows, 'System32'), join(windows, 'System32/WindowsPowerShell/v1.0')].join(';');
  const resumed = parameter('resume');
  if (resumed) {
    fixtureRoot(resumed); const phase = await runPhase(resumed, 2);
    const data = join(resumed, 'owner'), runner = new WindowsProcess(join(data, 'app/resources/server/AdaJob.exe'));
    const checkout = await ensureDevelopment(data, runner);
    const task = randomUUID(), files = new WorkspaceFiles(join(data, 'workspaces', task)); await files.initialize();
    const evaluator = await files.write('next.mjs', "console.log(JSON.stringify({checks:[{id:'continuity',passed:true,detail:'Next candidate prepared.'}],artifacts:[]}))", null, signal);
    const next = await new ChangeCandidates(data, runner).create(task, randomUUID(), { repository: checkout, benefit: 'Verify the next change starts from the active source.', affectedBehavior: ['Change continuity'], uncertainty: 'Preparation check only.', evaluator: { path: 'next.mjs', hash: evaluator.hash }, criteria: [{ id: 'continuity', required: true, description: 'A later candidate uses the adopted source.' }] }, signal, authorize);
    assert.equal(next.proposal.baselineCommit, phase.qualifiedCommit);
    await writeFile(join(resumed, 'phase-2.json'), JSON.stringify({ ...phase, subsequentBaseline: next.proposal.baselineCommit })); return;
  }
  const packaged = resolve(parameter('package') ?? 'release/Ada');
  const source = JSON.parse(await readFile(join(packaged, 'resources/development/source/source.json'), 'utf8'));
  assert.equal(source.dirty, false, 'Build a committed package before running full installed acceptance.');
  assert.equal(source.commit, buildIdentity.commit, 'Build the package and harness from the same committed source.');
  const root = await mkdtemp(join(tmpdir(), 'Ada installed self-change ')), data = join(root, 'owner');
  try {
    await mkdir(data);
    await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
    console.log('Installing a full package into isolated owner data, with no source checkout or system Git/npm.');
    await installAda(packaged, data, () => {});
    const first = await runPhase(root, 1); await writeFile(join(root, 'phase-1.json'), JSON.stringify(first));
    const state = new EngineState(data), stagedRoot = (await new EnginePackages(data).verify(first.release)).root;
    const launch = spawn(join(data, 'app/resources/server/node.exe'), [join(data, 'app/resources/server/main.cjs'), data], { env: processEnvironment(data), windowsHide: true, stdio: 'ignore' });
    const restarted = await wait(() => connection(data), 'Cold restart through the original installed launcher.');
    assert.notEqual(restarted.pid, launch.pid);
    assert.equal((await request(data, '/v1/health')).selfChangeAcceptance, 'installed-acceptance-1');
    assert.match(JSON.stringify(await request(data, '/v1/conversation')), /Owner evidence retained through installed change phase 1/);
    const desktopRestart = spawn(join(data, 'app/Ada.exe'), [], { env: { ...processEnvironment(data), ADA_DATA_DIR: data }, windowsHide: true, stdio: 'ignore' });
    const restartedDesktop = await wait(async () => { const value = await state.read<{ pid: number; reference?: { id: string } }>(join(state.root, 'desktop-status.json')); return value?.reference?.id === first.release.id && value.pid !== first.adoptedDesktopPid ? value : null; }, 'Cold restart of the selected desktop.');
    assert.notEqual(restartedDesktop.pid, desktopRestart.pid);
    await wait(async () => fetch(`http://127.0.0.1:${first.port}/json/version`, { signal: AbortSignal.timeout(1000) }).then(value => value.ok, () => false), 'Cold restarted native Electron.');
    const { chromium } = createRequire(join(data, 'development/checkout/package.json'))('playwright') as typeof import('playwright');
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${first.port}`);
    try {
      const page = await wait(async () => browser.contexts().flatMap(context => context.pages()).find(value => value.url() === 'ada://app/index.html') ?? null, 'Cold restarted desktop document.');
      assert.equal(await page.locator('#input').getAttribute('placeholder'), 'Message Ada acceptance 1…');
    } finally { await browser.close(); }
    await stopRuntime(root, data); launch.kill();
    console.log('Updating the isolated installation from its qualified complete package.');
    await installAda(stagedRoot, data, () => {});
    assert.equal((await state.selection())?.current, null);
    assert.equal(JSON.parse(await readFile(join(data, 'app/resources/server/runtime.json'), 'utf8')).build.commit, first.qualifiedCommit);
    assert.match(await readFile(join(first.candidate, 'apps/desktop/src/renderer/main.tsx'), 'utf8'), /Message Ada acceptance 1/);
    const child = await execute(join(data, 'app/resources/server/node.exe'), [join(first.candidate, 'dist/tests/test-installed-self-change.cjs'), `--resume=${root}`],
      { cwd: first.candidate, env: processEnvironment(data), windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
    process.stdout.write(child.stdout); process.stderr.write(child.stderr);
    const second = JSON.parse(await readFile(join(root, 'phase-2.json'), 'utf8'));
    assert.equal(second.baseCommit, first.qualifiedCommit);
    const tools = JSON.parse(await readFile(join(packaged, 'resources/development/toolchain.json'), 'utf8'));
    const report = { passed: true, package: packaged, noSystemGitOrNpm: true, dependencyNetworkRequired: true,
      sourceBytes: source.bytes, expandedToolBytes: tools.bytes, packagedToolBytes: tools.packagedBytes,
      modelInference: false, cleanWindowsVm: false, phases: [first, second], coldRestart: true, installerUpgrade: true,
      candidateHistoryPreserved: true, ownerDataRetained: true, scope: 'Native Windows acceptance with a clean PATH and isolated data, not a separate clean Windows VM or live model task.' };
    const reportPath = resolve(parameter('report') ?? 'artifacts/installed-self-change.json'); await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
  } finally {
    await stopRuntime(root, data).catch(error => console.error('Fixture shutdown:', error));
    fixtureRoot(root);
    if (process.argv.includes('--keep')) console.log(`Retained acceptance fixture: ${root}`);
    else await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
});
