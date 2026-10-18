import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { holdDataDirectory } from './data-directory-fixture.ts';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

// Hold the real native mutex for >45 seconds. All HTTP and model behavior is a fixture.
const scratch = await mkdtemp(join(tmpdir(), 'Ada startup progress '));
const directory = join(scratch, 'desktop-home'), serverHome = join(scratch, 'server-home');
const output = resolve('artifacts/startup-progress', process.argv.includes('--quick') ? 'quick' : '.');
const fixture = productPreviewFixture(), instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/v1/health') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ instanceId })); }
  else fixture.handle(request, response, url);
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitMs = process.argv.includes('--quick') ? 1500 : 47_000;
const until = async (check, timeout = 15000) => { const end = Date.now() + timeout; while (!await check()) { assert.ok(Date.now() < end, 'Expected isolated startup state.'); await sleep(50); } };
let desktop, desktopLock, serverLock, caller;
try {
  await mkdir(output, { recursive: true });
  await mkdir(join(directory, 'desktop'), { recursive: true }); await mkdir(serverHome);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false } };
  for (const home of [directory, serverHome]) await writeFile(join(home, 'installation.json'), JSON.stringify(installation));
  await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F18' }));
  await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, pid: process.pid, port: server.address().port }));
  await writeFile(join(serverHome, 'fixture.json'), JSON.stringify({ delayMs: 0, nativeProtection: true }));
  desktopLock = await holdDataDirectory(directory, scratch);
  // Each fixture executable is idle after it has acquired its own independent mutex.
  serverLock = await holdDataDirectory(serverHome, scratch);
  caller = spawn(process.execPath, [resolve('dist/tests/server-startup.test.cjs'), '--startup-caller', serverHome], { windowsHide: true, stdio: 'ignore' });
  const callerExit = new Promise(resolve => caller.once('close', resolve));
  const began = Date.now();
  const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--disable-features=CalculateNativeWinOcclusion'], env });
  const page = await desktop.firstWindow();
  await page.waitForURL(/startup-progress\.html$/);
  await page.getByRole('status').filter({ hasText: 'Waiting for another Ada process' }).waitFor();
  if (process.argv.includes('--quit-only')) {
    const quitting = Date.now();
    await Promise.race([desktop.close(), sleep(3000).then(() => { desktop.process().kill(); assert.fail('The startup window must not block application quit.'); })]);
    desktop = undefined;
    const evidence = { quitDuringProtectionMs: Date.now() - quitting };
    await writeFile(join(output, 'quit-evidence.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
  } else {
    const shownBeforeReleaseMs = Date.now() - began;
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused()), false);
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().x), -30000);
    const typography = [];
    for (const width of [320, 460]) {
      await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 260), width);
      await page.waitForTimeout(100);
      typography.push(await page.evaluate(() => {
        const style = getComputedStyle(document.querySelector('#phase'));
        return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight, overflow: document.documentElement.scrollWidth > innerWidth };
      }));
      assert.equal(typography.at(-1).size, '14px');
      assert.equal(typography.at(-1).overflow, false);
      await page.screenshot({ path: join(output, `waiting-${width}.png`) });
    }
    await until(async () => {
      const status = JSON.parse(await readFile(join(serverHome, 'server-startup.json'), 'utf8').catch(() => '{}'));
      return status.phase === 'protecting-data' && status.protection?.stage === 'waiting';
    });
    const initialStatus = JSON.parse(await readFile(join(serverHome, 'server-startup.json'), 'utf8'));
    while (Date.now() - began < waitMs) await sleep(Math.min(1000, waitMs - (Date.now() - began)));
    const waitingStatus = JSON.parse(await readFile(join(serverHome, 'server-startup.json'), 'utf8'));
    assert.equal(waitingStatus.phase, 'protecting-data');
    assert.equal(waitingStatus.updatedAt, initialStatus.updatedAt, 'Elapsed time must not pretend to be backend progress.');
    assert.equal(waitingStatus.failure, undefined);
    assert.equal(caller.exitCode, null);
    if (waitMs > 45_000) assert.ok(Number((await page.locator('#elapsed').innerText()).split(' ')[0]) >= 45);
    await page.screenshot({ path: join(output, waitMs > 45_000 ? 'waiting-after-45s.png' : 'waiting-after-release-delay.png') });
    await desktopLock.release(); desktopLock = undefined;
    await serverLock.release(); serverLock = undefined;
    assert.equal(await callerExit, 0);
    await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
    await backgroundDesktop(desktop);
    const readyStatus = JSON.parse(await readFile(join(serverHome, 'server-startup.json'), 'utf8'));
    assert.equal(readyStatus.phase, 'ready'); assert.equal(readyStatus.failure, undefined);
    assert.equal(readyStatus.protection?.stage, 'complete');
    assert.equal(readyStatus.attemptId, waitingStatus.attemptId);
    assert.equal((await readFile(join(serverHome, 'starts.txt'), 'utf8')).trim().split('\n').length, 1);
    const main = desktop.windows().find(page => page.url() === 'ada://app/index.html');
    await main.locator('.message p').first().waitFor();
    const mainTypography = await main.locator('.message p').first().evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; });
    assert.equal(typography[0].family, mainTypography.family);
    assert.equal(typography[0].size, mainTypography.size);
    assert.equal(typography[0].weight, mainTypography.weight);
    assert.equal(typography[0].lineHeight, mainTypography.lineHeight);
    const evidence = { shownBeforeReleaseMs, elapsedMs: Date.now() - began, widths: [320, 460], typography, mainTypography, status: readyStatus };
    await writeFile(join(output, 'evidence.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
  }
} finally {
  if (desktopLock) await desktopLock.release();
  if (serverLock) await serverLock.release();
  if (desktop) {
    const timeout = setTimeout(() => desktop.process().kill(), 5000);
    try { await desktop.close().catch(() => desktop.process().kill()); }
    finally { clearTimeout(timeout); }
  }
  if (caller?.exitCode === null) caller.kill();
  const starts = await readFile(join(serverHome, 'starts.txt'), 'utf8').catch(() => '');
  for (const pid of starts.trim().split('\n').map(Number).filter(pid => Number.isSafeInteger(pid) && pid > 0)) { try { process.kill(pid); } catch {} }
  for (const client of fixture.clients) client.end();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await sleep(200); await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
