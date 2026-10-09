import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'ada-readme-'));
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs')], env });
try {
  await desktop.firstWindow();
  const page = desktop.windows().find(view => view.url() === 'ada://app/index.html');
  assert.ok(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected', { timeout: 30000 });
  await page.locator('.model-trigger:not([disabled])').waitFor();
  const state = await page.evaluate(() => window.ada.state());
  state.connection = 'connected';
  const id = randomUUID(), text = 'Summarize my notes and keep the original files.';
  state.snapshot = { version: 1, sequence: 1, messages: [{ kind: 'input.accepted', commandId: id, sequence: 1, handling: 'handled', receivedAt: new Date().toISOString(), content: text }], tasks: [], handling: [{ commandId: id, revision: 2, status: 'handled', taskIds: [], consequences: [{ kind: 'reply', text: 'Your notes describe the laptop setup and the next UI changes. I kept the originals in memory, with their attached files and revision history.', span: { start: 0, end: text.length, quote: text } }] }] };
  await desktop.evaluate(({ BrowserWindow }, sample) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').webContents.send('ada:state-change', sample), state);
  await page.getByText(text, { exact: true }).waitFor();
  await page.getByText('Your notes describe the laptop setup', { exact: false }).waitFor();
  await page.locator('.connection-progress').waitFor({ state: 'hidden' });
  await page.locator('.model-trigger:not([disabled])').waitFor();
  await page.waitForTimeout(500);
  await mkdir('docs/images', { recursive: true });
  await page.screenshot({ path: 'docs/images/client.png' });
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000);
  await exited; clearTimeout(fallback);
  try { const c = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${c.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir()));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
