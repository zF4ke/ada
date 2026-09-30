import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

const reportPath = resolve('artifacts/installed-live-change.json'), report = JSON.parse(await readFile(reportPath, 'utf8'));
assert.equal(report.passed, true); assert.equal(dirname(resolve(report.root)), resolve(tmpdir())); assert.ok(basename(report.root).startsWith('Ada live installed change '));
const data = report.data, reference = report.selection.current, release = join(data, 'engine-releases', reference.id), selected = join(release, 'package');
const manifest = await readFile(join(release, 'release.json')); assert.equal(createHash('sha256').update(manifest).digest('hex'), reference.hash);
const environment = { ...process.env, ADA_DATA_DIR: data, PATH: [join(process.env.SystemRoot ?? 'C:/Windows', 'System32'), join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0'), report.existingModelConnector].join(';') };
delete environment.ELECTRON_RUN_AS_NODE;
const wait = async (read, label) => { const until = Date.now() + 60_000; for (;;) { const value = await read().catch(() => null); if (value) return value; assert.ok(Date.now() < until, label); await new Promise(done => setTimeout(done, 100)); } };
const request = async (path, body) => {
  const target = await wait(async () => JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')), 'The fixture server wrote its connection record.');
  const response = await fetch(`http://127.0.0.1:${target.port}${path}`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
  assert.ok(response.ok); return response.json();
};
console.log('Launching the sealed adopted client.');
const desktop = await electron.launch({ executablePath: join(selected, 'Ada.exe'), args: ['--show-after-setup'], env: environment });
const controller = desktop.process();
controller.once('exit', code => console.log(`Observed client exit ${code}.`));
console.log('The Electron inspector is connected.');
try {
  const page = await wait(async () => desktop.windows().find(page => page.url() === 'ada://app/index.html'), 'Adopted native composer opened.');
  console.log('The adopted composer document is open.');
  await page.locator('#input').waitFor({ state: 'attached', timeout: 30_000 });
  console.log('The actual composer is attached.');
  const nativePid = await desktop.evaluate(() => process.pid);
  assert.equal(await page.locator('#input').getAttribute('placeholder'), report.placeholder);
  const actual = await wait(async () => {
    const status = JSON.parse(await readFile(join(data, 'engine-releases/desktop-status.json'), 'utf8'));
    return status.reference?.id === reference.id && status.reference.hash === reference.hash && status.pid === nativePid ? status : null;
  }, 'Selected native engine reported readiness.');
  const health = await request('/v1/health'); assert.equal(health.installedLiveAcceptance, report.marker);
  assert.ok(JSON.stringify(await request('/v1/conversation')).includes(report.ownerNote));
  await mkdir('artifacts', { recursive: true }); await page.screenshot({ path: 'artifacts/installed-live-change-client.png' });
  Object.assign(report, { nativeDesktopObserved: true, nativeObservation: { launch: 'Sealed adopted engine executable', placeholder: report.placeholder, pid: actual.pid, reference: actual.reference, checkedAt: new Date().toISOString(), healthMarker: health.installedLiveAcceptance } });
} finally {
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  await Promise.race([desktop.close().catch(() => {}), new Promise(done => setTimeout(done, 5000))]);
  if (controller.exitCode === null) controller.kill();
}
const previousPid = report.nativeObservation.pid;
const launch = spawn(join(data, 'app/Ada.exe'), [], { env: environment, cwd: report.root, windowsHide: true, stdio: 'ignore' });
console.log('Restarting through the original installed launcher.');
try {
  const restarted = await wait(async () => {
    const status = JSON.parse(await readFile(join(data, 'engine-releases/desktop-status.json'), 'utf8'));
    return status.pid !== previousPid && status.reference?.id === reference.id && status.reference.hash === reference.hash && Date.now() - Date.parse(status.observedAt) < 10_000 ? status : null;
  }, 'The original installed launcher followed the adopted engine.');
  const identity = await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ProcessId=${restarted.pid}" | Select-Object ExecutablePath | ConvertTo-Json -Compress`], { windowsHide: true });
  assert.equal(resolve(JSON.parse(identity.stdout).ExecutablePath).toLowerCase(), resolve(selected, 'Ada.exe').toLowerCase());
  assert.equal((await request('/v1/health')).installedLiveAcceptance, report.marker);
  assert.ok(JSON.stringify(await request('/v1/conversation')).includes(report.ownerNote));
  report.originalLauncherRestart = { passed: true, pid: restarted.pid, reference: restarted.reference, executableMatched: true, nativeRendererReobserved: false };
  await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'), ['/PID', String(restarted.pid), '/T', '/F'], { windowsHide: true });
} finally { launch.kill(); await request('/v1/shutdown', { confirm: true }).catch(() => {}); }
await writeFile(reportPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: true, nativeDesktopObserved: report.nativeDesktopObserved, originalLauncherRestart: report.originalLauncherRestart, reportPath }));
