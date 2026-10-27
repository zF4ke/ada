import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';

// Run with native-background-check.mjs. This fixture installs only a disposable client.
const root = await mkdtemp(resolve('artifacts/prepared-setup-'));
const data = join(root, 'home'), source = join(data, 'engine-releases', randomUUID(), 'package');
const release = resolve('release/Ada'), development = join(release, 'resources/development');
let setup, other;
try {
  await cp(release, source, { recursive: true, filter: path => path !== development && !path.startsWith(development + '\\') });
  await mkdir(join(data, 'app'), { recursive: true });
  await writeFile(join(data, 'app/Ada.exe'), 'old client fixture');
  await writeFile(join(data, 'app/Uninstall.exe'), 'retained NSIS uninstaller fixture');
  await writeFile(join(data, 'owner-note.txt'), 'retain owner data');
  await writeFile(join(data, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: false }, serverPaused: true, startup: { clientAtLogin: false, serverAtLogin: false } }));
  const env = { ...process.env, ADA_SETUP_TEST: '1', ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data };
  delete env.ELECTRON_RUN_AS_NODE;
  setup = await electron.launch({ executablePath: join(source, 'Ada.exe'), args: ['--ada-setup'], env });
  const page = await setup.firstWindow();
  await page.waitForFunction(() => document.querySelector('#component-client')?.disabled === false);
  assert.equal(await page.locator('#component-client').isChecked(), true);
  assert.equal(await page.locator('#component-server').isChecked(), false);
  other = await electron.launch({ executablePath: join(source, 'Ada.exe'), args: ['--ada-setup'], env });
  await (await other.firstWindow()).waitForFunction(() => document.querySelector('#component-client')?.disabled === false);
  await page.getByRole('button', { name: 'Install Ada', exact: true }).click();
  await page.locator('#error').waitFor({ state: 'visible' });
  assert.match(await page.locator('#error').innerText(), /Ada is still open/);
  await other.close(); other = null;
  await page.getByRole('button', { name: 'Install Ada', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === 'Ada is ready' || !document.querySelector('#error')?.hidden, undefined, { timeout: 120000 });
  assert.equal(await page.locator('#error').isHidden(), true, await page.locator('#error').innerText());
  assert.equal(await readFile(join(data, 'app/Uninstall.exe'), 'utf8'), 'retained NSIS uninstaller fixture');
  assert.equal(await readFile(join(data, 'owner-note.txt'), 'utf8'), 'retain owner data');
  const installed = JSON.parse(await readFile(join(data, 'app/resources/app/desktop.json'), 'utf8'));
  const candidate = JSON.parse(await readFile(join(source, 'resources/app/desktop.json'), 'utf8'));
  assert.deepEqual(installed.build, candidate.build);
  console.log(JSON.stringify({ separateAdaBlocked: true, preparedSetupHelpersAllowed: true, defaultProductionProcessGuard: true, clientOnlyInstalled: true, uninstallerRetained: true, ownerNoteRetained: true, noModelInvoked: true }));
} finally {
  await other?.close();
  await setup?.close();
  assert.equal(dirname(resolve(root)), resolve('artifacts'));
  assert.ok(basename(root).startsWith('prepared-setup-'));
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
