import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';

if (!process.env.ADA_TEST_PACKAGE) await requireDesktopEntry();
const root = await mkdtemp(join(tmpdir(), 'Ada home native '));
const old = join(root, 'old'), next = join(root, 'new'), output = join(root, 'transfer');
for (const data of [old, next, output]) await mkdir(data);
for (const data of [old, next]) {
  await writeFile(join(data, 'installation.json'), JSON.stringify({ version: 1, components: { client: false, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: data === next }));
  await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
}
const packaged = process.env.ADA_TEST_PACKAGE;
let desktop;
async function launch(data) {
  const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: packaged ? resolve(packaged, 'resources/server/node.exe') : process.execPath };
  delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY; delete env.OPENCODE_API_KEY;
  desktop = await electron.launch({ executablePath: packaged ? resolve(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'), args: [...(packaged ? [] : [resolve('dist/desktop/main.cjs')]), '--ada-server-manager'], env });
  const page = await mainDesktopPage(desktop, 'ada://app/index.html?server-manager');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  return page;
}
async function close() { if (desktop) { const instance = desktop; desktop = undefined; await instance.close(); } }
async function folder(path) {
  // Supply a directory choice only; the real IPC handler and Node migration worker still run.
  await desktop.evaluate(({ dialog }, chosen) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] }); }, path);
}
try {
  let page = await launch(old);
  await page.getByRole('button', { name: 'Stop server', exact: true }).click();
  await page.getByRole('button', { name: 'Start server', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Move this server' }).waitFor();
  await page.getByRole('button', { name: 'Export home', exact: true }).click();
  await folder(output);
  await page.getByRole('button', { name: 'Choose folder', exact: true }).click();
  await page.getByText('Transfer saved. This server stays stopped until you cancel the move.', { exact: true }).waitFor();
  const bundle = join(output, (await readdir(output)).find(name => /^Ada-home-[a-f0-9-]+$/.test(name)));
  const manifest = JSON.parse(await readFile(join(bundle, 'manifest.json'), 'utf8'));
  assert.equal(manifest.schema, 21);
  await page.getByRole('button', { name: 'Start server', exact: true }).click();
  await page.getByText(/This server's home was exported|This server’s home was exported/).waitFor();
  assert.equal(JSON.parse(await readFile(join(old, 'installation.json'), 'utf8')).serverPaused, true);
  await mkdir('artifacts/migration', { recursive: true });
  await page.locator('.device-transfer').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/migration/exported-home.png' });
  await close();

  page = await launch(next);
  await page.getByRole('heading', { name: 'Move this server' }).waitFor();
  await page.getByRole('button', { name: 'Import home', exact: true }).click();
  await folder(bundle);
  await page.getByRole('button', { name: 'Choose transfer', exact: true }).click();
  await page.getByText('Home imported. Start the server, reconnect your models, and resume the tasks and schedules you want to continue.', { exact: true }).waitFor();
  assert.equal(JSON.parse(await readFile(join(next, 'home-migration.json'), 'utf8')).phase, 'complete');
  await page.getByRole('button', { name: 'Start server', exact: true }).click();
  await page.getByRole('button', { name: 'Stop server', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Stop server', exact: true }).click();
  await page.getByRole('button', { name: 'Start server', exact: true }).waitFor();
  await page.locator('.device-transfer').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'artifacts/migration/imported-home.png' });
  await close();
  console.log('Native server manager export/import, actual bundled Node worker, source startup hold and destination start/stop passed. Both homes were isolated on one Windows PC.');
} finally {
  await close().catch(() => {});
  for (const data of [old, next]) {
    try { const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  }
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
