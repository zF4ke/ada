import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada dismissal race ')), fixture = productPreviewFixture();
fixture.snapshot.messages = []; fixture.snapshot.handling = []; fixture.snapshot.tasks = [];
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const finding = text => ({ id: randomUUID(), kind: 'connection', text, evidence: [], triggerRecordIds: [], taskId: randomUUID(), createdAt: new Date().toISOString() });
const first = finding('A retained finding to dismiss.'), later = finding('A finding that arrived after the click.');
let items = [first], fail = true, held, holdNext = false;
const ackIds = [];
const server = createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/knowledge/insights') {
    const value = { items: items.slice(), nextCursor: null };
    if (holdNext && url.searchParams.get('receipt') === 'dismissed') { holdNext = false; held = () => answer(value); }
    else answer(value);
  } else if (url.pathname === '/v1/knowledge/insights/ack') {
    let body = ''; for await (const chunk of req) body += chunk;
    const { id, kind } = JSON.parse(body);
    if (kind === 'dismissed') {
      if (fail) { res.statusCode = 503; answer({ error: 'Temporary fixture failure.' }); return; }
      ackIds.push(id); items = items.filter(item => item.id !== id);
    }
    answer({ acknowledged: id });
  } else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected dismissal state.'); await new Promise(done => setTimeout(done, 20)); } };
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: packaged ? [] : [resolve('dist/desktop/main.cjs')], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.getByText(first.text, { exact: true }).waitFor();
  const dismissAll = page.getByRole('button', { name: 'Dismiss all messages', exact: true });
  await dismissAll.click(); await page.getByText('Could not dismiss everything. Try again.', { exact: true }).waitFor();
  assert.equal(await page.locator('.memory-insight').count(), 1);
  fail = false; holdNext = true; await until(() => !!held);
  await dismissAll.click(); await until(() => ackIds.includes(first.id));
  await until(async () => await page.locator('.memory-insight').count() === 0);
  items = [later]; held(); held = undefined;
  await new Promise(done => setTimeout(done, 200));
  assert.equal(await page.getByText(first.text, { exact: true }).count(), 0, 'A pre-dismissal response cannot restore the finding.');
  await page.getByText(later.text, { exact: true }).waitFor();
  assert.equal(await page.getByText('Could not dismiss everything. Try again.', { exact: true }).count(), 0);
  await mkdir('artifacts/memory', { recursive: true });
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').setSize(width, 420), width);
    await new Promise(done => setTimeout(done, 250));
    assert.ok(await dismissAll.isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow.');
    await page.screenshot({ path: `artifacts/memory/dismissal-${width}.png` });
  }
  await page.locator('.memory-insight').hover();
  await page.getByRole('button', { name: 'Dismiss insight', exact: true }).click();
  await until(async () => await page.locator('.memory-insight').count() === 0);
  assert.deepEqual(ackIds, [first.id, later.id]); assert.deepEqual(errors, []);
  console.log('Native failed receipt retry, stale poll suppression, new findings, individual dismissal and narrow/wide controls passed.');
} finally {
  held?.();
  if (desktop) await desktop.close();
  for (const client of fixture.clients) client.end();
  server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir()));
  await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
