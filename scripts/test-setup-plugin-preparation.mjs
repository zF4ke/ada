import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, link, writeFile, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

// Run through native-background-check.mjs. Every Ada path belongs to this fixture.
const root = await mkdtemp(join(tmpdir(), 'Ada Setup plugin preparation '));
const packaged = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada'), source = join(root, 'incoming'), data = join(root, 'home');
const output = resolve('artifacts/setup-plugin-preparation'); await mkdir(output, { recursive: true });
const hash = value => createHash('sha256').update(value).digest('hex');
async function snapshot(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const input = join(from, entry.name), destination = join(to, entry.name);
    if (relative(packaged, input).replaceAll('\\', '/') === 'resources/development') continue;
    assert.equal(entry.isSymbolicLink(), false);
    if (entry.isDirectory()) await snapshot(input, destination); else await link(input, destination);
  }
}
let app, server;
const result = { realHandlers: {}, rendererFixtures: {}, packageVersion: null };
try {
  // A private package snapshot deliberately omits its offline source/build kit.
  // Hard links avoid copying the Electron payload; this script never edits them.
  await snapshot(packaged, source);
  const runtime = JSON.parse(await readFile(join(source, 'resources/server/runtime.json'), 'utf8'));
  result.packageVersion = runtime.build.version;
  const id = randomUUID(), releaseRoot = join(data, 'runtime-releases', id), entry = 'exports.startServer = () => {};';
  await mkdir(releaseRoot, { recursive: true }); await mkdir(join(data, 'app/resources/server'), { recursive: true });
  await writeFile(join(data, 'app/Ada.exe'), 'Keep the installed executable.');
  await writeFile(join(data, 'app/resources/server/runtime.json'), JSON.stringify(runtime));
  await writeFile(join(data, 'owner-note.txt'), 'Keep the owner note.');
  const installation = JSON.stringify({ version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: false });
  await writeFile(join(data, 'installation.json'), installation);
  await writeFile(join(releaseRoot, 'runtime-entry.cjs'), entry);
  const manifest = JSON.stringify({ version: 1, id, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceCommit: 'a'.repeat(40), sourceHash: 'fixture', metadata: { protocol: 1, schema: runtime.schema, storageProtection: 1, build: runtime.build }, files: [{ path: 'runtime-entry.cjs', bytes: Buffer.byteLength(entry), hash: hash(entry) }] });
  await writeFile(join(releaseRoot, 'release.json'), manifest);
  const active = JSON.stringify({ version: 1, current: { id, hash: hash(manifest) }, previous: null, provisional: true, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() });
  await writeFile(join(data, 'runtime-releases/active.json'), active);
  const preparationId = randomUUID(), pendingId = randomUUID();
  const fence = { namespace: 'plugins', pendingId, generation: 0, descriptor: { compositionDigest: 'b'.repeat(64) } };
  const savedReady = { id: preparationId, status: 'ready', progress: null, prepared: fence, pendingChange: fence };
  await mkdir(join(data, 'plugin-compositions/setup-preparations'), { recursive: true });
  await writeFile(join(data, 'plugin-compositions/setup-last.json'), JSON.stringify({ id: preparationId }));
  await writeFile(join(data, 'plugin-compositions/setup-preparations', preparationId + '.json'), JSON.stringify(savedReady));
  let shutdowns = 0;
  const instanceId = randomUUID(), token = 'a'.repeat(64);
  server = createServer((request, response) => { response.setHeader('Content-Type', 'application/json'); if (request.url === '/v1/shutdown') shutdowns++; response.end(JSON.stringify(request.url === '/v1/health' ? { instanceId } : {})); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await writeFile(join(data, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
  const env = { ...process.env, ADA_SETUP_TEST: '1', ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data };
  for (const key of ['ELECTRON_RUN_AS_NODE', 'OPENROUTER_API_KEY', 'OPENCODE_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete env[key];
  app = await electron.launch({ executablePath: join(source, 'Ada.exe'), args: ['--ada-setup', '--mute-audio'], env });
  const page = await app.firstWindow(); await page.waitForFunction(() => !document.querySelector('#component-client').disabled);
  const opened = app.waitForEvent('window'); await page.locator('#action').click(); const review = await opened;
  review.setDefaultTimeout(15000); await review.locator('#plugin-review').waitFor();
  await review.locator('#plugin-review').click(); await review.locator('#plugin-prepare-error').waitFor();
  assert.match(await review.locator('#plugin-prepare-error').textContent(), /prepared|pending|selection|changed/i);
  assert.equal(await review.locator('#plugin-review').isEnabled(), true, 'A rejected review can be retried.');
  assert.equal((await app.windows()).length, 2, 'The unfenced descriptor opens no prepared installer.');
  result.realHandlers.unfencedReadyRejected = true;
  await review.locator('#plugin-cancel').click();
  await review.waitForFunction(() => document.querySelector('#plugin-stage').textContent.includes('cancelled'));
  await review.locator('#plugin-prepare').click();
  await review.waitForFunction(() => !document.querySelector('#plugin-prepare-error').hidden && /offline source\/build kit is missing/.test(document.querySelector('#plugin-prepare-error').textContent), undefined, { timeout: 60000 });
  assert.equal(await review.locator('#plugin-prepare').isEnabled(), true);
  assert.equal(shutdowns, 0); assert.equal(await readFile(join(data, 'installation.json'), 'utf8'), installation);
  assert.equal(await readFile(join(data, 'runtime-releases/active.json'), 'utf8'), active);
  assert.equal(await readFile(join(data, 'app/Ada.exe'), 'utf8'), 'Keep the installed executable.');
  for (const path of ['plugins/selection.json', 'desktop-plugins/selection.json', 'engine-releases/active.json']) await assert.rejects(readFile(join(data, path)), /ENOENT/);
  result.realHandlers.missingOfflineInputsBeforeShutdown = true;
  await review.screenshot({ path: join(output, 'real-offline-failure.png') });

  // The remaining states are explicit IPC fixtures, not qualified builds.
  await app.evaluate(({ ipcMain }, ready) => {
    globalThis.pluginPreparationFixture = { state: null, ready, starts: 0, cancels: 0, reviews: [] };
    for (const channel of ['setup:plugin-prepare', 'setup:plugin-status', 'setup:plugin-cancel', 'setup:plugin-review']) ipcMain.removeHandler(channel);
    ipcMain.handle('setup:plugin-prepare', () => { const f = globalThis.pluginPreparationFixture; f.starts++; return f.state = { id: f.ready.id, status: 'checking', progress: { phase: 'checking', detail: 'Checking retained package inputs' } }; });
    ipcMain.handle('setup:plugin-status', () => globalThis.pluginPreparationFixture.state);
    ipcMain.handle('setup:plugin-cancel', () => { const f = globalThis.pluginPreparationFixture; f.cancels++; return f.state = { ...f.state, status: 'cancelled', progress: null, prepared: undefined, pendingChange: undefined }; });
    ipcMain.handle('setup:plugin-review', () => { const f = globalThis.pluginPreparationFixture; assertFixture(f.state.status === 'ready' && JSON.stringify(f.state.prepared) === JSON.stringify(f.ready.prepared)); f.reviews.push(f.state.prepared); });
    function assertFixture(value) { if (!value) throw Error('The fixture descriptor changed.'); }
  }, savedReady);
  await review.locator('#plugin-prepare').click();
  await review.waitForFunction(() => document.querySelector('#plugin-stage').textContent === 'Checking retained package inputs');
  assert.equal(await review.locator('#plugin-progress').getAttribute('value'), null);
  assert.equal(await review.locator('#plugin-prepare').isDisabled(), true);
  assert.equal(await review.locator('#plugin-review').isHidden(), true, 'A build cannot be reviewed while it is preparing.');
  assert.equal(await review.locator('#merge').isDisabled(), true);
  await review.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await review.locator('#plugin-progress').evaluate(element => getComputedStyle(element).animationName), 'none');
  await app.evaluate(() => { const f = globalThis.pluginPreparationFixture; f.state = { ...f.state, status: 'building', progress: { phase: 'acquiring', bytes: 2 * 1024 ** 2, totalBytes: 8 * 1024 ** 2, detail: 'Retaining exact package files' } }; });
  await review.waitForFunction(() => document.querySelector('#plugin-progress').value === 25);
  assert.match(await review.locator('#plugin-detail').textContent(), /2.0 of 8.0 MB/);
  for (const [width, height, zoom] of [[560, 500, 1.25], [680, 690, 1]]) {
    await app.evaluate(({ BrowserWindow }, value) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('panel=review')); view.setSize(value.width, value.height); view.webContents.setZoomFactor(value.zoom); }, { width, height, zoom });
    await review.waitForFunction(expected => Math.abs(innerWidth - expected) <= 1, width / zoom);
    await review.locator('#plugin-preparation-view').evaluate(element => element.scrollIntoView({ block: 'nearest' }));
    const bounds = await review.locator('#plugin-progress').boundingBox();
    const geometry = await review.evaluate(() => ({ width: innerWidth, height: innerHeight, stage: getComputedStyle(document.querySelector('#plugin-stage')).fontFamily, control: getComputedStyle(document.querySelector('#plugin-prepare')).fontFamily, size: getComputedStyle(document.querySelector('#plugin-prepare')).fontSize }));
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= geometry.width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= geometry.height + 1);
    assert.match(geometry.stage, /Segoe UI/); assert.equal(geometry.stage, geometry.control); assert.equal(geometry.size, '13px');
    const actions = await review.evaluate(() => {
      const rect = element => { const value = element.getBoundingClientRect(); return { left: value.left, right: value.right, top: value.top, bottom: value.bottom }; };
      const body = document.querySelector('.review-body');
      const button = document.querySelector('#plugin-prepare');
      return { body: rect(body), stage: rect(document.querySelector('#plugin-stage')), button: rect(button), label: rect(document.querySelector('#plugin-prepare-label')), mark: rect(button.querySelector('svg')), cancel: rect(document.querySelector('#plugin-cancel')) };
    });
    for (const action of [actions.stage, actions.button, actions.cancel]) {
      assert.ok(action.left >= actions.body.left && action.right <= actions.body.right && action.top >= actions.body.top && action.bottom <= actions.body.bottom, 'The complete preparation action fits inside the scrolling body.');
    }
    assert.ok(actions.label.top > actions.button.top + 4 && actions.label.bottom < actions.button.bottom - 4, 'The preparation label has visible vertical padding.');
    assert.ok(actions.mark.right <= actions.label.left - 4 && Math.abs(actions.mark.top + actions.mark.bottom - actions.label.top - actions.label.bottom) < 2, 'The mark and label share one centered line.');
    const capture = await app.evaluate(async ({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('panel=review'));
      view.webContents.setBackgroundThrottling(false);
      await view.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      return (await view.webContents.capturePage()).toPNG().toString('base64');
    });
    await writeFile(join(output, `measured-${width}-${zoom}.png`), Buffer.from(capture, 'base64'));
    await writeFile(join(output, `geometry-${width}-${zoom}.json`), JSON.stringify(actions, null, 2));
  }
  await review.locator('#plugin-cancel').click(); await review.waitForFunction(() => document.querySelector('#plugin-stage').textContent.includes('cancelled'));
  assert.equal(await review.locator('#plugin-prepare').isEnabled(), true);
  assert.equal(await review.locator('#plugin-review').isHidden(), true);
  await review.locator('#plugin-prepare').click();
  await review.waitForFunction(() => document.querySelector('#plugin-stage').textContent === 'Checking retained package inputs');
  await app.evaluate(() => { const f = globalThis.pluginPreparationFixture; f.state = { ...f.state, status: 'failed', error: 'Fixture package check failed. Retained inputs stay available.' }; });
  await review.locator('#plugin-prepare-error').filter({ hasText: 'Fixture package check failed.' }).waitFor();
  assert.equal(await review.locator('#plugin-prepare').isEnabled(), true);
  assert.equal(await review.locator('#plugin-review').isHidden(), true);
  await review.locator('#plugin-prepare').click();
  await review.waitForFunction(() => document.querySelector('#plugin-stage').textContent === 'Checking retained package inputs');
  await app.evaluate(() => { const f = globalThis.pluginPreparationFixture; f.state = f.ready; });
  await review.waitForFunction(() => !document.querySelector('#plugin-review').hidden && document.querySelector('#plugin-progress').value === 100);
  assert.equal(await review.locator('#plugin-progress').getAttribute('value'), '100');
  await review.locator('#plugin-review').click();
  const fixture = await app.evaluate(() => globalThis.pluginPreparationFixture);
  assert.equal(fixture.starts, 3); assert.equal(fixture.cancels, 1); assert.deepEqual(fixture.reviews, [savedReady.prepared]);
  result.rendererFixtures = { indeterminate: true, measuredBytes: true, cancel: true, failureRetry: true, readyReviewExactDescriptor: true, narrowScaled: true, typography: true, reducedMotion: true };
  assert.equal(await readFile(join(data, 'owner-note.txt'), 'utf8'), 'Keep the owner note.');
  assert.equal(shutdowns, 0);
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log('PASS: real Setup rejects an unfenced ready build and missing offline inputs before shutdown; explicit IPC fixtures cover preparation progress, cancel, failure/retry, ready/review and scaled layout. No install or model request.');
} finally {
  if (app) await app.close();
  if (server) await new Promise(resolve => server.close(resolve));
  assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada Setup plugin preparation '));
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
