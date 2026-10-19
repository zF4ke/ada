import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada stable task answer ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const message = fixture.snapshot.messages[0], task = fixture.snapshot.tasks[0];
const summary = 'The full answer is **42**. Read the [first source](https://example.com/first).\n\nThe explanation and [second source](https://example.com/second) stay available.';
task.continuation = { result: { summary, files: [] }, answerDelivery: { sequence: 3, at: new Date().toISOString() } };
fixture.snapshot.tasks = [task]; fixture.snapshot.sequence = 3;
fixture.snapshot.handling[0].consequences = []; fixture.snapshot.handling[0].taskReplies = [];
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: 1, instanceId })); }
  else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep this draft.', outbox: [], keepOpen: true, autoHide: false,
  alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const until = async predicate => { const deadline = Date.now() + 10000; while (!await predicate()) { assert.ok(Date.now() < deadline, 'Expected task-answer state.'); await new Promise(done => setTimeout(done, 25)); } };
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio'], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  const answer = page.locator(`.ada-response[data-task-id="${task.id}"]`);
  await answer.waitFor();
  if (!process.argv.includes('--navigation-only')) {
    await answer.evaluate(element => { window.originalAnswer = element; window.originalText = element.innerText; const range = document.createRange(); range.selectNodeContents(element.querySelector('p')); getSelection().removeAllRanges(); getSelection().addRange(range); window.originalSelection = getSelection().toString(); });
    const replacement = { ...fixture.snapshot.handling[0], revision: 10, taskReplies: [{ taskId: task.id, ordinal: 0 }], consequences: [{ kind: 'reply', text: 'A shorter answer without either source.', span: { start: 0, end: message.content.length, quote: message.content } }] };
    fixture.snapshot.handling = [replacement]; fixture.snapshot.sequence = 4;
    for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: 4, handling: replacement })}\n\n`);
    await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.sequence >= 4));
    assert.equal(await answer.count(), 1);
    assert.equal(await answer.evaluate(element => element === window.originalAnswer && element.innerText === window.originalText), true, 'Late follow-through must preserve the same answer node and text.');
    assert.equal(await answer.locator('a').count(), 2);
    assert.equal(await page.evaluate(() => getSelection().toString() === window.originalSelection), true, 'Reading selection survives the late update.');
  }
  for (const width of [760, 460]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 620), width);
    await page.evaluate(() => window.ada.navigate('conversation'));
    await answer.locator('.task-answer-origin').click();
    await page.getByRole('dialog', { name: 'Task thread', exact: true }).waitFor();
    await page.evaluate(() => window.ada.navigate('tasks'));
    await until(() => page.locator('.destination-panel[aria-label="Tasks"]').isVisible());
    assert.equal(await page.locator('dialog:modal').count(), 0, 'Leaving Messages must release its task-thread modal so other tabs accept clicks.');
    await page.locator('.destination-panel .task-row .disclosure-trigger').first().click({ timeout: 2000 });
    await page.getByRole('button', { name: 'Open task thread', exact: true }).click();
    await page.getByRole('dialog', { name: 'Task thread', exact: true }).waitFor();
    await page.evaluate(() => window.ada.navigate('conversation'));
    await until(() => page.locator('dialog:modal').count().then(count => count === 0));
    await answer.locator('.task-answer-origin').click();
    await page.getByRole('dialog', { name: 'Task thread', exact: true }).waitFor();
    await page.evaluate(() => window.ada.navigate('settings'));
    await page.getByRole('tab', { name: 'General', exact: true }).click({ timeout: 2000 });
    assert.equal(await page.locator('dialog:modal').count(), 0);
    await page.evaluate(() => window.ada.navigate('conversation'));
    await until(() => answer.isVisible());
    assert.equal(await page.locator('dialog:modal').count(), 0, 'Returning to Messages must not reopen the old modal.');
  }
  await mkdir('artifacts/task-answer-stability', { recursive: true });
  await page.screenshot({ path: 'artifacts/task-answer-stability/messages-460.png' });
  assert.equal(await page.locator('textarea').inputValue(), 'Keep this draft.');
  console.log(JSON.stringify({ widths: [760, 460], canonicalAnswer: true, stableNode: true, linksPreserved: 2, readingSelectionPreserved: true, messagesThreadNavigation: true, tasksThreadNavigation: true, settingsClickable: true, draftPreserved: true }));
} finally {
  if (desktop) await Promise.race([desktop.close(), new Promise(done => setTimeout(done, 5000))]);
  for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
