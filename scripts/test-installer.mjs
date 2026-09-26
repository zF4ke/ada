import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const data = await mkdtemp(join(tmpdir(), 'ada-setup-check-'));
await writeFile(join(data, 'owner-note.txt'), 'keep this');
await mkdir(join(data, 'app'));
await writeFile(join(data, 'app', 'old-build.txt'), 'old version');
const env = { ...process.env, ADA_SETUP_DATA_DIR: data, ADA_SETUP_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('release/Ada/Ada.exe'), args: ['--ada-setup'], env, timeout: 30000 });
try {
  const page = await desktop.firstWindow();
  assert.equal(await page.title(), 'Install Ada');
  assert.equal(await page.locator('.mark').evaluate(element => element.tagName), 'IMG');
  assert.equal(await page.locator('footer').count(), 0);
  await page.getByRole('button', { name: 'Install Ada' }).click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === 'Ada is ready' || !document.querySelector('#error')?.hidden, { timeout: 120000 });
  assert.equal(await page.locator('#error').isHidden(), true, await page.locator('#error').textContent());
  assert.equal(await page.locator('#title').textContent(), 'Ada is ready');
  assert.equal(await readFile(join(data, 'owner-note.txt'), 'utf8'), 'keep this');
  assert.ok((await stat(join(data, 'app', 'Ada.exe'))).size > 0);
  await assert.rejects(stat(join(data, 'app', 'old-build.txt')));
  assert.equal(await page.locator('[role="progressbar"]').getAttribute('aria-valuenow'), '100');
  console.log('Setup copied Ada, replaced the old app, and preserved owner data.');
} finally {
  await desktop.close();
  await rm(data, { recursive: true, force: true });
}
