import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { openDatabase } from '../apps/server/src/security/database.ts';
import { prepareDataProtection, activateDataProtection } from '../apps/server/src/security/data-protection.ts';
import { readStoredFile } from '../packages/security/src/files.ts';

const data = await mkdtemp(join(tmpdir(), 'ada-setup-check-'));
await writeFile(join(data, 'owner-note.txt'), 'keep this');
await mkdir(join(data, 'app'));
await writeFile(join(data, 'app', 'old-build.txt'), 'old version');
const original = openDatabase(join(data, 'ada.sqlite'));
try { original.exec("CREATE TABLE preserved_fixture(value TEXT); INSERT INTO preserved_fixture VALUES ('encrypted owner data survives setup');"); }
finally { original.close(); }
await mkdir(join(data, 'desktop'));
await writeFile(join(data, 'desktop', 'input.json'), JSON.stringify({ version: 1, draft: 'encrypted draft survives setup', outbox: [] }));
await prepareDataProtection(data, 'disposable setup master password fixture'); await activateDataProtection(data);
const hash = value => createHash('sha256').update(value).digest('hex');
const releaseId = randomUUID(), releaseRoot = join(data, 'runtime-releases', releaseId);
await mkdir(releaseRoot, { recursive: true });
const entry = 'exports.startServer = () => {};';
await writeFile(join(releaseRoot, 'runtime-entry.cjs'), entry);
const runtime = JSON.parse(await readFile(resolve('release/Ada/resources/server/runtime.json'), 'utf8'));
const release = { version: 1, id: releaseId, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(),
  sourceCommit: 'a'.repeat(40), sourceHash: 'fixture', metadata: { protocol: 1, schema: runtime.schema, storageProtection: 1, build: runtime.build },
  files: [{ path: 'runtime-entry.cjs', hash: hash(entry), bytes: Buffer.byteLength(entry) }] };
const releaseText = JSON.stringify(release), reference = { id: releaseId, hash: hash(releaseText) };
await writeFile(join(releaseRoot, 'release.json'), releaseText);
await writeFile(join(data, 'runtime-releases', 'active.json'), JSON.stringify({ version: 1, current: reference, previous: null,
  provisional: true, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }));
const env = { ...process.env, ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data, ADA_SETUP_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('release/Ada/Ada.exe'), args: ['--ada-setup'], env, timeout: 30000 });
try {
  const page = await desktop.firstWindow();
  assert.equal(await page.title(), 'Install Ada');
  assert.equal(await page.locator('.mark').evaluate(element => element.tagName), 'IMG');
  assert.equal(await page.locator('footer').count(), 0);
  await page.waitForFunction(() => document.querySelector('#component-client')?.disabled === false);
  assert.equal(await page.locator('#source-choice').isHidden(), true, 'An unmerged local change gets its own review window');
  const reviewOpened = desktop.waitForEvent('window');
  await page.locator('#action').click();
  const review = await reviewOpened;
  await review.getByRole('radio', { name: "Use this installer's version" }).check();
  await review.locator('#review-continue').click();
  assert.equal(await page.locator('#action').isEnabled(), true);
  assert.equal(await page.getByRole('switch').count(), 2, 'Client and Server use the shared toggles.');
  for (const toggle of await page.getByRole('switch').all()) {
    const size = await toggle.evaluate(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }));
    assert.deepEqual(size, { width: 32, height: 18 });
  }
  const client = page.locator('#component-client');
  const selected = await client.isChecked(); await client.focus(); await page.keyboard.press('Space');
  assert.equal(await client.isChecked(), !selected); await page.keyboard.press('Space'); assert.equal(await client.isChecked(), selected);
  await mkdir('tmp/desktop', { recursive: true }); await page.screenshot({ path: 'tmp/desktop/setup-toggles.png' });
  await page.getByRole('button', { name: 'Install Ada' }).click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === 'Ada is ready' || !document.querySelector('#error')?.hidden, { timeout: 120000 });
  assert.equal(await page.locator('#error').isHidden(), true, await page.locator('#error').textContent());
  assert.equal(await page.locator('#title').textContent(), 'Ada is ready');
  const sourceOpened = desktop.waitForEvent('window');
  await page.locator('#personal-open').click();
  const sourceSettings = await sourceOpened;
  await sourceSettings.waitForFunction(() => !document.querySelector('#personal-save').disabled);
  assert.equal(await sourceSettings.locator('#personal-error').isHidden(), true, 'Source settings work after installation');
  await sourceSettings.locator('#personal-back').click();
  assert.equal(await readFile(join(data, 'owner-note.txt'), 'utf8'), 'keep this');
  const retained = openDatabase(join(data, 'ada.sqlite'), { readonly: true });
  try { assert.equal(retained.prepare('SELECT value FROM preserved_fixture').pluck().get(), 'encrypted owner data survives setup'); }
  finally { retained.close(); }
  assert.equal(JSON.parse((await readStoredFile(join(data, 'desktop', 'input.json'))).toString()).draft, 'encrypted draft survives setup');
  assert.ok((await stat(join(data, 'app', 'Ada.exe'))).size > 0);
  const installedSelection = JSON.parse(await readFile(join(data, 'runtime-releases', 'active.json'), 'utf8'));
  assert.equal(installedSelection.current, null, 'Setup activates the merged installed build');
  assert.deepEqual(installedSelection.previous, reference, 'The earlier self-change release stays available');
  assert.equal(await readFile(join(releaseRoot, 'release.json'), 'utf8'), releaseText, 'The exact prior release and source identity remain sealed');
  await assert.rejects(stat(join(data, 'app', 'old-build.txt')));
  assert.equal(await page.locator('[role="progressbar"]').getAttribute('aria-valuenow'), '100');
  console.log('Setup copied Ada, replaced the old app, and preserved encrypted owner data and draft.');
} finally {
  await desktop.close();
  await rm(data, { recursive: true, force: true });
}

const legacyData = await mkdtemp(join(tmpdir(), 'ada-setup-legacy-'));
await writeFile(join(legacyData, 'owner-note.txt'), 'keep this too');
await mkdir(join(legacyData, 'app'));
await writeFile(join(legacyData, 'app', 'old-build.txt'), 'old version');
const token = 'a'.repeat(64), instanceId = 'legacy-instance';
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url === '/v1/health') response.end(JSON.stringify({ instanceId }));
  else { response.statusCode = 404; response.end('{}'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let oldDesktop;
try {
  const port = server.address().port;
  await writeFile(join(legacyData, 'connection.json'), JSON.stringify({ version: 1, port, token, instanceId, pid: process.pid }));
  oldDesktop = await electron.launch({ executablePath: resolve('release/Ada/Ada.exe'), args: ['--ada-setup'], env: { ...env, ADA_SETUP_DATA_DIR: legacyData, ADA_DATA_DIR: legacyData }, timeout: 30000 });
  const page = await oldDesktop.firstWindow();
  await page.getByRole('button', { name: 'Install Ada' }).click();
  await page.waitForFunction(() => !document.querySelector('#error')?.hidden, { timeout: 120000 });
  assert.match(await page.locator('#error').textContent(), /older Ada server cannot stop.*restart Windows/i);
  await assert.rejects(stat(join(legacyData, 'app', 'Ada.exe')));
  assert.equal(await readFile(join(legacyData, 'app', 'old-build.txt'), 'utf8'), 'old version');
  assert.equal(await readFile(join(legacyData, 'owner-note.txt'), 'utf8'), 'keep this too');
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1/health`)).status, 200);
  console.log('Legacy shutdown refusal preserves installed files, owner data and the running server.');
} finally {
  if (oldDesktop) await oldDesktop.close();
  await new Promise(resolve => server.close(resolve));
  await rm(legacyData, { recursive: true, force: true });
}

const busyData = await mkdtemp(join(tmpdir(), 'ada-setup-busy-'));
await mkdir(join(busyData, 'app'));
await writeFile(join(busyData, 'app', 'old-build.txt'), 'old version');
await mkdir(join(busyData, 'app.previous-manual'));
await writeFile(join(busyData, 'app.previous-manual', 'keep.txt'), 'unrelated folder');
const busyDesktop = await electron.launch({ executablePath: resolve('release/Ada/Ada.exe'), args: ['--ada-setup'], env: { ...env, ADA_SETUP_DATA_DIR: busyData, ADA_DATA_DIR: busyData, ADA_SETUP_TEST_BACKUP_BUSY: '1', ADA_SETUP_TEST_CLEANUP_BUSY_ONCE: '1' }, timeout: 30000 });
let busyClosed = false;
try {
  const page = await busyDesktop.firstWindow();
  await page.getByRole('button', { name: 'Install Ada' }).click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === 'Ada is ready' || !document.querySelector('#error')?.hidden, { timeout: 120000 });
  assert.equal(await page.getByRole('heading', { name: 'Ada is ready' }).count(), 1, await page.locator('#error').textContent());
  assert.equal(await page.locator('#error').isHidden(), true);
  assert.ok((await stat(join(busyData, 'app', 'Ada.exe'))).size > 0);
  await busyDesktop.close();
  busyClosed = true;
  const transactions = (await readdir(join(busyData, 'setup-recovery'))).filter(name => /^[a-f0-9-]{36}$/i.test(name));
  const confirmed = (await Promise.all(transactions.map(async id => JSON.parse(await readFile(join(busyData, 'setup-recovery', id, 'journal.json'), 'utf8'))))).filter(item => item.phase === 'confirmed');
  assert.equal(confirmed.length, 1, 'Real startup confirmation completes the install transaction.');
  assert.equal(await readFile(join(confirmed[0].backup, 'old-build.txt'), 'utf8'), 'old version', 'The latest confirmed app backup remains available for recovery.');
  assert.equal(await readFile(join(busyData, 'app.previous-manual', 'keep.txt'), 'utf8'), 'unrelated folder');
  console.log('Setup retains its confirmed recovery backup and leaves unrelated backups alone.');
} finally {
  if (!busyClosed) await busyDesktop.close();
  await rm(busyData, { recursive: true, force: true });
}
