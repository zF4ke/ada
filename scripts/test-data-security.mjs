import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { prepareDataProtection, activateDataProtection, dataSecurityState, recoveryPath } from '../apps/server/src/security/data-protection.ts';
import { forgetDataKey } from '../packages/security/src/data-key.ts';
import { writeStoredFile, readStoredFile } from '../packages/security/src/files.ts';
import { unwrapRecoveryKey } from '../packages/security/src/recovery.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';

await requireDesktopEntry();
const packaged = process.env.ADA_TEST_PACKAGE_DIR ? resolve(process.env.ADA_TEST_PACKAGE_DIR) : undefined;
const directory = await mkdtemp(join(tmpdir(), 'Ada native data security ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const password = 'disposable native master password fixture', replacement = 'replacement native master password fixture';
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: 1, instanceId })); }
  else if (url.pathname === '/v1/shutdown') { res.setHeader('Content-Type', 'application/json'); res.end('{}'); }
  else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
let desktop;
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected desktop security state.'); await new Promise(done => setTimeout(done, 30)); } };
async function launch(manager = false) {
  console.log(manager ? 'Opening recovery manager fixture.' : 'Opening encrypted client fixture.');
  const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ executablePath: packaged ? join(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'), args: [...packaged ? [] : [resolve('dist/desktop/main.cjs')], '--background', ...manager ? ['--ada-server-manager'] : [], '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const errors = []; desktop.process().stderr.on('data', bytes => errors.push(bytes.toString()));
  try { await desktop.firstWindow({ timeout: 15_000 }); }
  catch (error) { desktop.process().kill(); throw new Error(`Security fixture did not open: ${errors.join('')}`, { cause: error }); }
  try { await until(() => desktop.windows().some(page => page.url().startsWith('ada://app/index.html') && !page.url().includes('?navigation'))); }
  catch (error) { throw new Error(`The security fixture did not reach its main window: ${errors.join('')}`, { cause: error }); }
  if (!manager) await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url().startsWith('ada://app/index.html') && !page.url().includes('?navigation'));
  await desktop.evaluate(({ app }) => { app.relaunch = () => {}; });
  return page;
}
try {
  await mkdir(join(directory, 'desktop')); await mkdir('artifacts/data-security', { recursive: true });
  const database = openDatabase(join(directory, 'ada.sqlite'));
  try { database.exec("CREATE TABLE recovery_fixture(value TEXT); INSERT INTO recovery_fixture VALUES ('native database survives recovery');"); }
  finally { database.close(); }
  await writeFile(join(directory, 'desktop', 'input.json'), JSON.stringify({ version: 1, draft: 'native draft survives recovery', outbox: [], shortcut: 'Control+Alt+Shift+F10' }));
  const installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: false };
  await writeFile(join(directory, 'installation.json'), JSON.stringify(installation));
  await prepareDataProtection(directory, password); await activateDataProtection(directory);
  console.log('Encrypted native fixture prepared.');
  await writeStoredFile(join(directory, 'connection.json'), Buffer.from(JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid })));
  let page = await launch();
  console.log('Encrypted client opened.');
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  console.log('Encrypted fixture connected.');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation'));
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  console.log('General settings opened.');
  await page.getByRole('button', { name: 'Change master password', exact: true }).click();
  const change = page.getByRole('dialog', { name: 'Change master password', exact: true });
  await change.getByLabel('Current master password', { exact: true }).fill('wrong native password fixture');
  await change.getByLabel('New master password', { exact: true }).fill(replacement);
  await change.getByLabel('Confirm master password', { exact: true }).fill(replacement);
  await change.getByRole('button', { name: 'Change password', exact: true }).click();
  await change.locator('.inline-notice').waitFor();
  console.log('Wrong password rejected in the dialog.');
  assert.equal(await change.getByLabel('New master password', { exact: true }).inputValue(), replacement);
  await change.getByLabel('Current master password', { exact: true }).fill(password);
  await change.getByRole('button', { name: 'Change password', exact: true }).click();
  await change.waitFor({ state: 'detached' });
  console.log('Master password changed through IPC.');
  await page.getByText('Master password changed.', { exact: true }).waitFor();
  const key = await unwrapRecoveryKey(await readFile(recoveryPath(directory)), replacement); key.fill(0);
  await assert.rejects(unwrapRecoveryKey(await readFile(recoveryPath(directory)), password));
  await desktop.close(); desktop = undefined;
  console.log('Encrypted client closed.');
  await writeFile(join(directory, 'installation.json'), JSON.stringify({ ...installation, serverPaused: true }));
  await rm(join(directory, 'data-key.json.dpapi')); forgetDataKey(directory);
  assert.equal((await dataSecurityState(directory)).phase, 'needs-recovery');
  page = await launch(true);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Recover this PC', exact: true }).click();
  const recover = page.getByRole('dialog', { name: 'Recover encrypted data', exact: true });
  await recover.getByLabel('Master password', { exact: true }).fill('wrong recovery fixture');
  await recover.getByRole('button', { name: 'Recover and restart', exact: true }).click();
  await recover.locator('.inline-notice').waitFor();
  assert.equal((await dataSecurityState(directory)).phase, 'needs-recovery');
  const audit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').withTags(['wcag2a', 'wcag2aa']).analyze();
  assert.deepEqual(audit.violations.map(rule => rule.id), []);
  for (const width of [740, 1000]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL().includes('index.html')); view.setSize(width, 620); }, width);
    await page.waitForTimeout(250);
    assert.ok(await recover.evaluate(element => element.scrollWidth <= element.clientWidth));
    await page.screenshot({ path: `artifacts/data-security/recovery-${width}.png` });
  }
  await recover.getByLabel('Master password', { exact: true }).fill(replacement);
  await recover.getByRole('button', { name: 'Recover and restart', exact: true }).click();
  try { await until(async () => (await dataSecurityState(directory)).phase === 'encrypted'); }
  catch (error) { throw new Error(await recover.locator('.inline-notice').innerText(), { cause: error }); }
  const recoveredDatabase = openDatabase(join(directory, 'ada.sqlite'), { readonly: true });
  try { assert.equal(recoveredDatabase.prepare('SELECT value FROM recovery_fixture').pluck().get(), 'native database survives recovery'); }
  finally { recoveredDatabase.close(); }
  assert.equal(JSON.parse((await readStoredFile(join(directory, 'desktop', 'input.json'))).toString()).draft, 'native draft survives recovery');
  await desktop.close(); desktop = undefined;
  await writeFile(join(directory, 'installation.json'), JSON.stringify(installation));
  const markerPath = join(directory, 'data-protection.json'), marker = JSON.parse(await readFile(markerPath, 'utf8'));
  await writeFile(markerPath, JSON.stringify({ ...marker, phase: 'migrating' }));
  page = await launch();
  assert.equal((await dataSecurityState(directory)).phase, 'encrypted');
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  assert.equal(await page.evaluate(async () => (await window.ada.state()).local.draft), 'native draft survives recovery');
  console.log(JSON.stringify({ packaged: Boolean(packaged), passwordChange: true, wrongPasswordPreservesData: true, recoveryManager: true, startupWorker: true, draftPreserved: true, managerWidths: [740, 1000] }));
} finally {
  console.log('Closing security fixture.');
  if (desktop) { const timer = setTimeout(() => desktop?.process().kill(), 5_000); try { await desktop.close().catch(() => {}); } finally { clearTimeout(timer); } }
  console.log('Security fixture desktop closed.');
  for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  console.log('Security fixture server closed.');
  forgetDataKey(directory); forgetDataKey(join(directory, 'security')); await rm(directory, { recursive: true, force: true });
}
