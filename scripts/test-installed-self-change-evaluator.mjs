import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// The harness substitutes the expected values before retaining this evaluator.
const expected = __ADA_ACCEPTANCE_EXPECTED__;
const cwd = process.cwd(), execute = promisify(execFile);
const checks = ['native-build', 'desktop-change', 'server-change'].map(id => ({ id, passed: false, detail: 'Not observed.' }));
const artifacts = [];
const fixture = await mkdtemp(join(tmpdir(), 'Ada evaluated installed change '));
let desktop, server, connection;
const wait = async read => {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await new Promise(done => setTimeout(done, 100)); }
  throw new Error('The isolated native observation did not become ready.');
};
try {
  await execute(process.execPath, [join(cwd, 'scripts/install-dependencies.mjs'), '--reuse'], { cwd, env: process.env, windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
  await execute(process.execPath, [join(cwd, 'scripts/build.mjs')], { cwd, env: process.env, windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
  checks[0] = { id: 'native-build', passed: true, detail: 'Server and desktop built from this exact worktree.' };
  const { requireDesktopEntry } = await import(pathToFileURL(join(cwd, 'scripts/desktop-preflight.mjs')).href);
  await requireDesktopEntry(cwd);
  await writeFile(join(fixture, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
  server = spawn(process.execPath, [join(cwd, 'dist/server/main.cjs'), fixture], { cwd, env: process.env, windowsHide: true, stdio: 'ignore' });
  connection = await wait(async () => {
    if (server.exitCode !== null) throw new Error('The evaluated server exited before readiness.');
    try {
      const value = JSON.parse(await readFile(join(fixture, 'connection.json'), 'utf8'));
      const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: AbortSignal.timeout(1000) });
      return response.ok ? value : null;
    } catch { return null; }
  });
  const health = await fetch(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` } }).then(value => value.json());
  checks[2] = { id: 'server-change', passed: health.selfChangeAcceptance === expected.marker, detail: `Observed server marker ${JSON.stringify(health.selfChangeAcceptance ?? null)}.` };
  const { _electron } = createRequire(join(cwd, 'package.json'))('playwright');
  const env = { ...process.env, ADA_DATA_DIR: fixture, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await _electron.launch({ executablePath: join(cwd, 'node_modules/electron/dist/electron.exe'), args: [join(cwd, 'dist/desktop/main.cjs')], env });
  await desktop.firstWindow();
  const page = await wait(async () => desktop.windows().find(value => value.url() === 'ada://app/index.html') ?? null);
  await page.locator('#input').waitFor({ state: 'attached', timeout: 30_000 });
  const placeholder = await page.locator('#input').getAttribute('placeholder');
  checks[1] = { id: 'desktop-change', passed: placeholder === expected.placeholder, detail: `Observed native input placeholder ${JSON.stringify(placeholder)}.` };
  artifacts.push({ name: 'native-observation', value: { health: { selfChangeAcceptance: health.selfChangeAcceptance ?? null }, placeholder,
    runtime: JSON.parse(await readFile(join(cwd, 'dist/server/runtime.json'), 'utf8')), desktop: JSON.parse(await readFile(join(cwd, 'dist/desktop/desktop.json'), 'utf8')) } });
} catch (error) {
  artifacts.push({ name: 'observation-error', value: error instanceof Error ? error.message : String(error) });
} finally {
  if (desktop) await desktop.close().catch(() => {});
  if (connection) await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }).catch(() => {});
  if (server && server.exitCode === null) {
    await Promise.race([new Promise(done => server.once('exit', done)), new Promise(done => setTimeout(done, 5000))]);
    if (server.exitCode === null) server.kill();
  }
  if (dirname(resolve(fixture)) !== resolve(tmpdir()) || !basename(fixture).startsWith('Ada evaluated installed change ')) throw new Error('Unexpected evaluator fixture directory.');
  await rm(fixture, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
console.log(JSON.stringify({ checks, artifacts }));
