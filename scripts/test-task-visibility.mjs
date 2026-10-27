import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada task visibility '));
const reducedMotion = !process.argv.includes('--motion');
const artifacts = resolve(reducedMotion ? 'tmp/task-visibility' : 'tmp/task-visibility-motion'); await mkdir(artifacts, { recursive: true });
const fixture = productPreviewFixture(), instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const root = fixture.snapshot.tasks[0], running = fixture.snapshot.tasks[1];
root.goal = 'Prepare the reading report'; running.goal = 'Check the original sources'; running.parentId = root.id;
const child = { ...running, id: randomUUID(), goal: 'Read the cited passages', parentId: running.id, status: 'waiting', intent: 'pause' };
const failed = { ...running, id: randomUUID(), goal: 'A failed task remains available', sourceCommandId: root.sourceCommandId, parentId: null, status: 'failed' };
fixture.snapshot.tasks.push(child, failed);
const requests = []; let heldContext;
const answer = (response, value) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(value)); };
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/v1/health') answer(response, { version: 1, instanceId });
  else if (url.pathname === '/v1/tasks/context') heldContext = response;
  else if (url.pathname === '/v1/schedules/reminders') answer(response, { items: [], nextCursor: null });
  else if (url.pathname === '/v1/knowledge/insights') answer(response, { items: [], nextCursor: null });
  else { if (url.pathname === '/v1/tasks/command') requests.push(url.pathname); fixture.handle(request, response, url); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep this draft', outbox: [], dismissedTasks: [root.id, running.id, child.id], shortcut: 'Control+Alt+Shift+F9', autoHide: false,
  alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
const until = async check => { const deadline = Date.now() + 15000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected task visibility fixture state.'); await new Promise(done => setTimeout(done, 25)); } };
let desktop;
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'),
    args: [...packaged ? [] : [resolve('dist/desktop/main.cjs')], '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html'), rail = desktop.windows().find(page => page.url().endsWith('?navigation'));
  await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  assert.equal(await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).isDisabled(), true, 'The message source of ongoing work cannot be dismissed.');
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByRole('button', { name: root.goal, exact: true }).waitFor();
  assert.equal(await page.locator('.task-row').count(), 4, 'Old dismissal flags do not hide active work or its ancestors.');
  assert.equal(await page.getByRole('button', { name: 'Dismiss all tasks', exact: true }).isDisabled(), true, 'Bulk dismissal preserves failed and active work.');
  assert.equal(await page.getByRole('button', { name: 'Show dismissed tasks', exact: true }).isDisabled(), true, 'Unsafe old flags do not create a second history copy.');
  await page.getByRole('tab', { name: 'Active', exact: true }).click();
  await until(async () => await page.locator('.task-row[data-dismissing]').count() === 0);
  assert.equal(await page.locator('.task-row').count(), 3, 'The Active view settles to one copy of each active task.');
  await page.getByRole('button', { name: child.goal, exact: true }).waitFor();
  await page.getByRole('tab', { name: 'All tasks', exact: true }).click();
  await until(async () => await page.locator('.task-row[data-dismissing]').count() === 0);
  const parentToggle = () => page.getByRole('button', { name: `Hide subtasks of ${root.goal}`, exact: true });
  const childToggle = () => page.getByRole('button', { name: `Hide subtasks of ${running.goal}`, exact: true });
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); window.setBounds({ ...window.getBounds(), width, height: 620 }); }, width);
    await parentToggle().waitFor();
    assert.equal(await parentToggle().getAttribute('aria-expanded'), 'true');
    assert.equal(await childToggle().getAttribute('aria-expanded'), 'true');
    const typography = await page.evaluate(() => {
      const props = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight'];
      return ['.task-children-heading', '.task-status', '.task-title'].map(selector => { const style = getComputedStyle(document.querySelector(selector)); return Object.fromEntries(props.map(prop => [prop, style[prop]])); });
    });
    assert.equal(typography[0].fontFamily, typography[1].fontFamily); assert.equal(typography[0].fontSize, typography[1].fontSize);
    assert.equal(typography[0].fontWeight, typography[2].fontWeight, 'Subtask headings retain the neighboring control weight.');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: join(artifacts, `tasks-expanded-${width}.png`) });
    await childToggle().focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(id => document.getElementById(`subtasks-${id}`).parentElement.hidden, running.id);
    const expandedHeight = await page.locator(`[id="subtasks-${root.id}"]`).evaluate(element => element.parentElement.getBoundingClientRect().height);
    await parentToggle().focus(); await page.keyboard.press('Space');
    if (!reducedMotion) {
      const samples = await page.evaluate(async id => { const values = []; for (let frame = 0; frame < 30; frame++) { await new Promise(requestAnimationFrame); values.push(document.getElementById(`subtasks-${id}`).parentElement.getBoundingClientRect().height); } return values; }, root.id);
      assert.ok(samples.some(height => height > 1 && height < expandedHeight - 1), 'Subtask collapse passes through measured intermediate heights.');
    }
    await page.waitForFunction(id => document.getElementById(`subtasks-${id}`).parentElement.hidden, root.id);
    const collapsed = page.getByRole('button', { name: `Show subtasks of ${root.goal}`, exact: true });
    assert.equal(await collapsed.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByRole('button', { name: child.goal, exact: true }).isVisible(), false);
    await page.screenshot({ path: join(artifacts, `tasks-collapsed-${width}.png`) });
    await collapsed.press('Enter');
    const nested = page.getByRole('button', { name: `Show subtasks of ${running.goal}`, exact: true });
    assert.equal(await nested.getAttribute('aria-expanded'), 'false', 'Closing a parent preserves its nested collapse state.');
    await nested.click();
    await page.getByRole('button', { name: root.goal, exact: true }).click();
    await page.getByRole('tab', { name: 'Evidence', exact: true }).click();
    const loading = page.getByRole('status').filter({ hasText: 'Loading evidence…' }); await loading.waitFor();
    const metrics = await loading.evaluate(element => {
      const icon = element.querySelector('.ui-spinner').getBoundingClientRect(), text = element.querySelector('span:last-child').getBoundingClientRect(), style = getComputedStyle(element);
      return { gap: text.left - icon.right, family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, overflow: element.scrollWidth > element.clientWidth };
    });
    assert.equal(metrics.gap, 8); assert.equal(metrics.size, '13px'); assert.equal(metrics.family, typography[1].fontFamily); assert.equal(metrics.overflow, false);
    await page.screenshot({ path: join(artifacts, `evidence-loading-${width}.png`) });
    await until(() => Boolean(heldContext)); answer(heldContext, null); heldContext = undefined;
    await page.getByText('No evidence selected yet.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close task thread', exact: true }).click();
  }
  assert.equal(await page.locator('#input').inputValue(), 'Keep this draft');
  assert.deepEqual(requests, []); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ legacyActiveVisibility: true, safeDismissal: true, expandedByDefault: true, nestedStatePreserved: true, keyboard: true, evidenceSpinnerGap: 8, widths: [460, 760], nativeIsolated: true, reducedMotion }));
} finally {
  heldContext?.end('null'); await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
