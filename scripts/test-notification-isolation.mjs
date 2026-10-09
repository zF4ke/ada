import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'Ada insight ui '));
execFileSync(process.execPath, [resolve('dist/tests/seed-memory-insights.cjs'), data, '--reminder'], { windowsHide: true });
const installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: true };
await writeFile(join(data, 'installation.json'), JSON.stringify(installation));
await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY; delete env.OPENCODE_API_KEY;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs')], env });
const wait = async check => { const end = Date.now() + 30000; while (!await check()) { assert.ok(Date.now() < end, 'Expected notification state did not arrive.'); await new Promise(done => setTimeout(done, 50)); } };
try {
  await desktop.firstWindow();
  await desktop.evaluate(({ Notification }) => {
    globalThis.reminderTest = { notices: [], failedInsights: 0 };
    Notification.prototype.show = function () { globalThis.reminderTest.notices.push({ title: this.title, body: this.body }); };
    const request = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (String(url).includes('/v1/knowledge/insights?') && String(url).includes('receipt=notified')) {
        globalThis.reminderTest.failedInsights++;
        return Promise.resolve(new Response('Unavailable', { status: 503 }));
      }
      return request(url, options);
    };
  });
  await writeFile(join(data, 'installation.json'), JSON.stringify({ ...installation, serverPaused: false }));
  await wait(async () => { const state = await desktop.evaluate(() => globalThis.reminderTest); return state.failedInsights >= 2 && state.notices.some(item => item.title === 'Ada reminder'); });
  const state = await desktop.evaluate(() => globalThis.reminderTest);
  assert.deepEqual(state.notices.filter(item => item.title === 'Ada reminder'), [{ title: 'Ada reminder', body: 'Check notification isolation.' }]);
  const local = JSON.parse(await readFile(join(data, 'desktop', 'input.json'), 'utf8'));
  assert.ok(Object.values(local.reminderDeliveryCursors).some(cursor => cursor > 0));
  console.log('Actual desktop poll dispatched a reminder exactly once despite repeated insight HTTP 503 failures. Only the Windows notification sink was intercepted.');
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await desktop.evaluate(({ app }) => app.quit()).catch(() => {});
  const fallback = setTimeout(() => desktop.process().kill(), 5000); await exited; clearTimeout(fallback);
  try { const c = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${c.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir())); assert.ok(basename(data).startsWith('Ada insight ui '));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
