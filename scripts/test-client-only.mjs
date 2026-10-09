import { _electron as electron } from 'playwright';
import { mkdtemp, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'ada-client-only-'));
await writeFile(join(data, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: false }, startup: { clientAtLogin: false, serverAtLogin: false } }));
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs')], env });
try {
  await desktop.firstWindow();
  const page = desktop.windows().find(view => view.url() === 'ada://app/index.html');
  assert.ok(page);
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor({ timeout: 30000 });
  await page.locator('.device-identity p').waitFor();
  assert.ok((await page.locator('.device-identity p').textContent()).startsWith('Client'));
  await assert.rejects(stat(join(data, 'connection.json')), { code: 'ENOENT' });
  assert.equal(await page.getByRole('button', { name: 'Open server manager' }).count(), 0);
  console.log('Client-only startup opens pairing and does not create a local server.');
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000);
  await exited; clearTimeout(fallback);
  assert.equal(dirname(resolve(data)), resolve(tmpdir()));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
