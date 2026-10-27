import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada recovery controls ')), fixture = productPreviewFixture();
fixture.snapshot.tasks = [];
const current = { id: randomUUID(), hash: 'a'.repeat(64) }, previous = { id: randomUUID(), hash: 'b'.repeat(64) }, older = { id: randomUUID(), hash: 'c'.repeat(64) };
const unavailableReason = 'Older builds requiring a separate storage migration cannot be selected.';
const runtime = { selection: { version: 1, current, previous, provisional: false, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }, build: { version: '0.16.13', commit: null }, changes: [], versions: [
  { reference: previous, version: '0.16.12', previous: true, available: true },
  { reference: older, version: '0.16.11', previous: false, available: true },
  ...Array.from({ length: 17 }, () => ({ reference: { id: randomUUID(), hash: 'd'.repeat(64) }, version: '0.9.2', previous: false, available: false, reason: unavailableReason })),
] };
const requests = [], instanceId = randomUUID(), token = randomBytes(32).toString('hex');
let rejectNextRestore = false, applications = [], checkpointEntries = [];
const sampleApp = { application: 'reading-list', releaseId: randomUUID(), revision: 1, name: 'Reading list', purpose: 'Keep articles and the next thing to read in one place.', version: '1', stateSchema: { type: 'object' }, state: { next: 'Designing clear settings', saved: 4 }, actions: [] };
const answer = (res, value) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
const server = createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') answer(res, { version: 1, instanceId });
  else if (url.pathname === '/v1/runtime') answer(res, runtime);
  else if (url.pathname === '/v1/runtime/restore') { const chunks = []; for await (const chunk of req) chunks.push(chunk); requests.push(JSON.parse(Buffer.concat(chunks))); if (rejectNextRestore) { rejectNextRestore = false; res.statusCode = 409; answer(res, { message: 'This saved version is no longer available.' }); } else answer(res, { requested: true }); }
  else if (url.pathname === '/v1/checkpoints') answer(res, checkpointEntries);
  else if (url.pathname === '/v1/knowledge') answer(res, { records: [], nextCursor: null });
  else if (url.pathname === '/v1/models/costs') { const total = { usd: 0, requests: 0, known: 0, pending: 0, unknown: 0 }; answer(res, { observedAt: new Date().toISOString(), since: null, dayStart: new Date().toISOString(), today: total, total, models: [] }); }
  else if (url.pathname === '/v1/devices') answer(res, { local: { id: instanceId, name: 'Fixture PC', host: '127.0.0.1', port: 0, role: 'client-server', version: '0.16.14' }, enabled: false, listening: false, tailscale: false, knowledge: { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 }, database: null, peers: [], discovered: [], conflicts: [] });
  else if (url.pathname === '/v1/toolkit') answer(res, applications);
  else if (url.pathname === '/v1/schedules' || url.pathname === '/v1/schedules/reminders') answer(res, { items: [], nextCursor: null, reminders: [], nextReminderCursor: null });
  else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], autoHide: false, shortcut: 'Control+Alt+Shift+F9', display: { windowSize: 100, interfaceScale: 100, fitToContent: false }, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--mute-audio'], env });
  await backgroundDesktop(desktop);
  const page = await mainDesktopPage(desktop); page.setDefaultTimeout(15000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  const rail = desktop.windows().find(p => p.url().endsWith('?navigation')); assert.ok(rail);
  const incoming = randomUUID(), content = 'Synthetic unread reply';
  const events = [
    { kind: 'input.accepted', commandId: incoming, content, receivedAt: new Date().toISOString() },
    { kind: 'input.handled', handling: { commandId: incoming, revision: 1, status: 'handled', taskIds: [], consequences: [{ kind: 'reply', text: 'A fixture answer.', span: { start: 0, end: content.length, quote: content } }] } },
  ];
  const streamDeadline = Date.now() + 10000;
  while (!fixture.clients.size && Date.now() < streamDeadline) await new Promise(done => setTimeout(done, 20));
  assert.ok(fixture.clients.size > 0, 'The fixture event stream must be open before delivering an alert.');
  for (const event of events) for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ ...event, sequence: ++fixture.snapshot.sequence })}\n\n`);
  await page.waitForFunction(async () => Object.values((await window.ada.state()).local.alertLedger ?? {}).some(ledger => ledger.unread === 1));
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('?navigation')).emit('focus'));
  await page.waitForFunction(async () => Object.values((await window.ada.state()).local.alertLedger ?? {}).every(ledger => ledger.unread === 0));
  await mkdir('artifacts/recovery-controls', { recursive: true });
  const rows = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'ada://app/index.html'); w.setSize(width, 760); }, width);
    await rail.getByRole('button', { name: 'Apps', exact: true }).click();
    await page.getByText('Build something useful with Ada', { exact: true }).waitFor();
    const gap = await page.locator('.toolkit-content').evaluate(element => element.getBoundingClientRect().bottom - element.querySelector('.empty-state p').getBoundingClientRect().bottom);
    assert.ok(gap <= 17, `Apps empty-state bottom gap was ${gap}px.`);
    assert.equal(await page.locator('.toolkit-app-list').count(), 0);
    const title = await page.locator('.toolkit-content .view-title').evaluate(element => { const s = getComputedStyle(element); return { font: s.font, lineHeight: s.lineHeight, icon: element.querySelector('svg').getBoundingClientRect().width }; });
    await page.screenshot({ path: `artifacts/recovery-controls/apps-${width}.png` });
    applications = [sampleApp]; await page.getByRole('button', { name: 'Refresh apps', exact: true }).click();
    await page.getByRole('button', { name: /Reading list Keep articles/ }).click();
    await page.getByText('Designing clear settings', { exact: true }).waitFor();
    const readerGap = await page.locator('.toolkit-content').evaluate(element => element.getBoundingClientRect().bottom - element.querySelector('.toolkit-application > :last-child').getBoundingClientRect().bottom);
    assert.equal(readerGap, 16, 'Populated apps retain the same footer inset.');
    await page.screenshot({ path: `artifacts/recovery-controls/app-reader-${width}.png` });
    await page.getByRole('button', { name: 'Back to apps', exact: true }).click(); applications = [];
    await page.getByRole('button', { name: 'Refresh apps', exact: true }).click();
    await page.getByText('Build something useful with Ada', { exact: true }).waitFor();
    await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('tab', { name: 'Scheduled', exact: true }).click();
    await page.getByText('No upcoming schedules.', { exact: true }).waitFor();
    const scheduled = await page.locator('.schedule-heading .view-title').evaluate(element => { const s = getComputedStyle(element); return { font: s.font, lineHeight: s.lineHeight, icon: element.querySelector('svg').getBoundingClientRect().width }; });
    assert.deepEqual(scheduled, title);
    assert.equal(await page.locator('.schedule-empty').evaluate(element => getComputedStyle(element).fontSize), '14px');
    await page.screenshot({ path: `artifacts/recovery-controls/scheduled-${width}.png` });
    await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
    await page.getByText('Keep a recovery copy', { exact: true }).waitFor();
    const recoveryGap = await page.locator('.recovery-content').evaluate(element => element.getBoundingClientRect().bottom - element.querySelector('.empty-state p').getBoundingClientRect().bottom);
    assert.equal(recoveryGap, gap, 'Recovery and Apps empty states must have the same bottom inset.');
    await page.locator('.recovery-content .empty-state').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/recovery-controls/recovery-empty-${width}.png` });
    await page.getByRole('button', { name: 'Restore previous version', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Restore server version', exact: true }); await dialog.waitFor();
    assert.equal(requests.length, 0, 'Opening the picker must not restore anything.');
    assert.equal(await dialog.getByText(unavailableReason, { exact: true }).count(), 1, 'Repeated unavailable history shares one explanation.');
    await page.screenshot({ path: `artifacts/recovery-controls/restore-${width}.png` });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(requests.length, 0, 'Cancel must not restore anything.');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const peerFooters = [];
    for (const [destination, selector] of [['Memory', '.memory-browser'], ['Costs', '.costs-content'], ['Devices', '.devices-compact'], ['Settings', '.model-panel-content']]) {
      await rail.getByRole('button', { name: destination, exact: true }).click();
      const body = page.locator(selector); await body.waitFor();
      if (destination === 'Memory') await page.getByRole('button', { name: 'Write a note', exact: true }).waitFor();
      if (destination === 'Costs') await page.getByText('No model usage yet.', { exact: true }).waitFor();
      const padding = await body.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom));
      assert.equal(padding, 16, `${destination} uses the same footer inset.`);
      await body.evaluate(element => element.scrollIntoView({ block: 'end' }));
      await page.screenshot({ path: `artifacts/recovery-controls/footer-${destination.toLowerCase()}-${width}.png` });
      peerFooters.push({ destination, padding });
    }
    checkpointEntries = [{ id: crypto.randomUUID(), pinned: false, checkpoint: { version: 1, id: crypto.randomUUID(), createdAt: new Date().toISOString(), runtimeVersion: '0.16.14', schema: 24, database: { bytes: 1024, hash: 'e'.repeat(64) }, assets: [] } }];
    await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
    await page.getByRole('list', { name: 'Saved checkpoints', exact: true }).waitFor();
    const populatedRecoveryGap = await page.locator('.recovery-content').evaluate(element => element.getBoundingClientRect().bottom - element.querySelector('.recovery-row').getBoundingClientRect().bottom);
    assert.equal(populatedRecoveryGap, 16, 'Populated Recovery has the same footer inset.');
    await page.locator('.recovery-row').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/recovery-controls/recovery-populated-${width}.png` });
    checkpointEntries = [];
    await rail.getByRole('button', { name: 'Apps', exact: true }).click();
    await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
    rows.push({ width, emptyBottomGap: gap, populatedBottomGap: readerGap, recoveryBottomGap: recoveryGap, populatedRecoveryGap, peerFooters, typography: title, cancelledWithoutRequest: true });
  }
  await page.getByRole('button', { name: 'Restore previous version', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore server version', exact: true });
  await dialog.getByRole('combobox', { name: 'Version to restore' }).click();
  await page.getByRole('option', { name: 'v0.16.11', exact: true }).click();
  rejectNextRestore = true;
  await dialog.getByRole('button', { name: 'Restore v0.16.11', exact: true }).click();
  await dialog.getByText('This saved version is no longer available.', { exact: true }).waitFor();
  assert.equal(await dialog.getByRole('combobox', { name: 'Version to restore' }).isEnabled(), true, 'A rejected request must not lock version selection.');
  await dialog.getByRole('combobox', { name: 'Version to restore' }).click();
  await page.getByRole('option', { name: 'v0.16.12, previous', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Version to restore' }).click();
  await page.getByRole('option', { name: 'v0.16.11', exact: true }).click();
  await dialog.getByRole('button', { name: 'Restore v0.16.11', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(requests.length, 2); assert.notEqual(requests[0].id, requests[1].id); assert.deepEqual(requests[1].target, older); assert.deepEqual(requests[1].expected, current);
  console.log(JSON.stringify({ passed: true, rows, acceptedRequests: 1, rejectedBeforeAdmission: 1, selectionRecoveredAfterRejection: true, selectedVersion: '0.16.11', taskbarAttentionClearedBySidebar: true, realRestoration: false }));
} catch (error) { console.error(error); throw error; } finally {
  for (const client of fixture.clients) client.end();
  if (desktop) {
    const stopped = new Promise(done => desktop.process().once('exit', done));
    const kill = setTimeout(() => desktop.process().kill(), 5000);
    await Promise.race([desktop.close(), stopped]); clearTimeout(kill);
  }
  await new Promise(done => server.close(done));
  assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + '\\'));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
