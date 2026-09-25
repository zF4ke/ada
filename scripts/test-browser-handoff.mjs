import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

await mkdir('tmp/browser-handoff', { recursive: true });
await build({ entryPoints: ['apps/server/src/work/browser.ts', 'apps/server/src/work/browser-owner.ts'], outdir: 'tmp/browser-handoff', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', external: ['playwright-core'] });
const require = createRequire(import.meta.url), { BrowserTools } = require('../tmp/browser-handoff/browser.cjs'), { launchOwnedBrowser } = require('../tmp/browser-handoff/browser-owner.cjs');
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html');
  if (request.url?.startsWith('/signed-in')) { response.setHeader('Set-Cookie', 'fixture-session=active; HttpOnly; SameSite=Strict'); response.end('<title>Ada owner fixture</title><h1>Fixture signed in</h1>'); }
  else response.end('<title>Ada owner fixture</title><h1>Disposable sign-in</h1><form action="/signed-in"><label>Fixture password<input type="password" name="ignored"></label><button>Sign in</button></form>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let owned;
const tools = new BrowserTools(async visible => {
  assert.equal(visible, true); owned = await launchOwnedBrowser(resolve('dist/server/browser-host.cjs'), resolve('dist/server/AdaJob.exe'), visible); return owned;
});
try {
  let retained = 0;
  const run = (name, args) => tools.execute('owner-fixture', name, args, new AbortController().signal, async () => true, async () => { retained++; return {}; });
  const handoff = await run('browser_handoff', { url: `http://127.0.0.1:${server.address().port}`, reason: 'Complete the disposable sign-in.' });
  assert.equal(handoff.outcome, 'succeeded', JSON.stringify(handoff)); assert.equal(retained, 0);
  const cdp = await owned.browser.newBrowserCDPSession(), info = await cdp.send('SystemInfo.getProcessInfo');
  const pid = info.processInfo.find(process => process.type === 'browser').id;
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)}).MainWindowHandle.ToInt64()`], { windowsHide: true });
  assert.ok(Number(stdout.trim()) > 0, 'The managed browser has a native window for owner interaction');
  const page = owned.browser.contexts()[0].pages()[0];
  assert.equal((await run('browser_observe', { offset: 0 })).outcome, 'failed');
  // The fixture drives the owner's controls directly, outside Ada's blocked tools.
  await page.getByLabel('Fixture password').fill('synthetic-only');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Fixture signed in' }).waitFor();
  await page.screenshot({ path: 'tmp/browser-handoff/signed-in.png' });
  tools.resumeOwner('owner-fixture');
  const observed = await run('browser_observe', { offset: 0 });
  assert.equal(observed.outcome, 'succeeded'); assert.match(observed.value.text, /Fixture signed in/);
  assert.equal(retained, 1); assert.equal((await owned.browser.contexts()[0].cookies()).find(cookie => cookie.name === 'fixture-session')?.value, 'active');
  await tools.close('owner-fixture'); assert.equal(owned.browser.isConnected(), false);
  console.log('Visible Windows browser, isolated owner sign-in, held Ada observation, continued session and owned-process cleanup passed.');
} finally { await tools.closeAll(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
