import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada history readers ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), at = new Date().toISOString();
const calls = [], reviewCalls = [];
let failReview = true;
let showFindings = false;
const findings = Array.from({ length: 25 }, (_, index) => ({ id: `finding-${index}`, kind: 'connection', text: `Retained finding ${index}`, taskId: randomUUID(), createdAt: at, evidence: [], triggerRecordIds: [] }));
const jobs = Array.from({ length: 30 }, (_, index) => ({ id: `review-${30 - index}`, cursor: 30 - index, taskId: randomUUID(), createdAt: at,
  seeds: [{ reason: 'new-source', recordId: 'fixture', revisionId: 'fixture', sequence: index, text: 'Fixture' }],
  task: { ...fixture.snapshot.tasks[0], id: randomUUID(), purpose: 'memory-review', status: 'failed', waitReason: 'Fixture review needs attention.', continuation: null } }));
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/knowledge/insights') {
    const after = Number(url.searchParams.get('after')) || 0;
    answer({ items: showFindings ? findings.slice(after, after + 20) : [], nextCursor: showFindings && after === 0 ? 20 : null });
  }
  else if (url.pathname === '/v1/knowledge/browse') answer({ records: [], nextCursor: null });
  else if (url.pathname === '/v1/knowledge/reviews') {
    const before = Number(url.searchParams.get('before')) || 31; reviewCalls.push(before);
    if (before === 21 && failReview) { res.statusCode = 503; answer({ message: 'Fixture page unavailable' }); return; }
    const selected = jobs.filter(job => job.cursor < before), page = selected.slice(0, 10);
    answer({ enabled: false, sequence: 1, jobs: page, nextCursor: selected.length > 10 ? page.at(-1).cursor : null });
  } else if (url.pathname === '/v1/models/costs') {
    const total = { usd: 1, requests: 1, known: 1, pending: 0, unknown: 0 };
    answer({ observedAt: at, since: at, dayStart: at, today: total, total, models: [], recent: [{ id: 'fixture', model: 'fixture', providers: [], startedAt: at, cost: 1, pending: false }] });
  } else if (url.pathname === '/v1/models/accounting') {
    const before = Number(url.searchParams.get('before')) || 31; calls.push(before);
    const reports = Array.from({ length: before === 31 ? 20 : 10 }, (_, index) => ({ sequence: before - index - 1, observedAt: at, origin: 'stream', usage: { cost: 1 } }));
    answer({ reports, olderCursor: before === 31 ? 11 : null });
  } else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' }, shortcut: 'Control+Alt+Shift+F8' }));
await mkdir('artifacts/history-readers', { recursive: true });
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--mute-audio'], env });
  await desktop.firstWindow();
  const deadline = Date.now() + 30000;
  while (!desktop.windows().some(page => page.url() === 'ada://app/index.html')) { assert.ok(Date.now() < deadline); await new Promise(done => setTimeout(done, 50)); }
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.evaluate(() => window.ada.navigate('memory'));
  await page.getByRole('button', { name: 'Memory review', exact: true }).click();
  const reviews = page.getByRole('region', { name: 'Memory review', exact: true });
  await reviews.locator('.memory-review-row').first().waitFor();
  assert.equal(reviewCalls.filter(cursor => cursor === 21).length, 0, 'Hidden boundary does not load older reviews');
  await reviews.locator('.scroll-loader').scrollIntoViewIfNeeded();
  await reviews.locator('.scroll-loader').getByRole('button', { name: 'Retry', exact: true }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(reviewCalls.filter(cursor => cursor === 21).length, 1, 'A failed visible page does not retry in a loop');
  failReview = false;
  await reviews.locator('.scroll-loader').getByRole('button', { name: 'Retry', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.memory-review-row').length === 20);
  await reviews.locator('.scroll-loader').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('.memory-review-row').length === 30);
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 780), width);
    const trigger = reviews.locator('.memory-review-row .disclosure-trigger').first();
    await trigger.scrollIntoViewIfNeeded(); await trigger.hover();
    assert.equal(await trigger.evaluate(element => getComputedStyle(element).borderRadius), '0px');
    await page.screenshot({ path: `artifacts/history-readers/reviews-${width}.png` });
  }
  await page.waitForTimeout(5200);
  assert.equal(await reviews.locator('.memory-review-row').count(), 30, 'Polling retains all loaded reviews');
  await page.evaluate(() => window.ada.navigate('costs'));
  await page.locator('.accounting-requests .disclosure-trigger').click();
  await page.locator('.accounting-evidence p').first().waitFor();
  await page.locator('.accounting-evidence .scroll-loader').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('.accounting-evidence p').length === 30);
  assert.deepEqual(calls, [31, 11]);
  await page.screenshot({ path: 'artifacts/history-readers/accounting.png' });
  showFindings = true;
  await page.evaluate(() => window.ada.navigate('conversation'));
  await page.locator('.memory-insight').first().waitFor();
  await page.locator('.messages > li .scroll-loader').evaluateAll(elements => elements[0]?.scrollIntoView({ block: 'nearest' }));
  await page.waitForFunction(() => document.querySelectorAll('.memory-insight').length === 25);
  await page.waitForTimeout(2200);
  assert.equal(await page.locator('.memory-insight').count(), 25, 'Polling keeps older findings loaded');
  console.log(JSON.stringify({ reviewPages: 3, retainedAfterPoll: 30, squareHover: true, widths: [460, 760], explicitFailureRetry: true, accountingPages: 2, findingPages: 2, noModelCalls: true }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
