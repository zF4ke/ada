import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada markdown settings ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const text = '# Your ideas\n\n**Keep it readable.**\n\n- Markdown in chat\n- Consistent settings\n\n| Feature | State |\n| --- | --- |\n| Reading | Ready |\n\n```js\nconst safe = true;\n```\n\n[More ideas](notes/more.md)\n\n[Unsafe](javascript:alert(1))\n\n<img src="https://example.invalid/track" onerror="alert(1)">';
const bytes = Buffer.from(text), file = { path: 'ada-only-ideas.md', hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
const moreBytes = Buffer.from('# More ideas\n\n[Back to ideas](../ada-only-ideas.md)');
const more = { path: 'notes/more.md', hash: createHash('sha256').update(moreBytes).digest('hex'), bytes: moreBytes.length };
const task = fixture.snapshot.tasks[0];
fixture.snapshot.tasks = [task]; task.continuation.result = { summary: 'Your ideas are ready.', files: [file, more] };
fixture.snapshot.handling[0].consequences[0].text = '**Here are your ideas.**\n\n[Your ideas shared with Ada](ada-only-ideas.md)\n\n[Missing file](missing.md)\n\n[Unsafe](javascript:alert(1))';
const artifactRequests = [];
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/tasks/artifact') {
    const path = url.searchParams.get('path'); artifactRequests.push(path);
    const entry = path === file.path ? file : path === more.path ? more : undefined;
    if (!entry || url.searchParams.get('id') !== task.id) { res.writeHead(404).end(); return; }
    answer({ taskId: task.id, ...entry, files: [file, more], mediaType: 'text/plain', base64: (entry === file ? bytes : moreBytes).toString('base64') });
  } else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected desktop state.'); await new Promise(done => setTimeout(done, 25)); } };
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: packaged ? [] : [resolve('dist/desktop/main.cjs')], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.locator('.model-trigger').click(); await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  const typography = await page.evaluate(() => {
    const style = selector => { const value = getComputedStyle(document.querySelector(selector)); return { family: value.fontFamily, size: value.fontSize, weight: value.fontWeight, lineHeight: value.lineHeight }; };
    return { category: style('#settings-tab-connectors'), navigation: style('#model-tab-settings'), provider: style('.provider-key-entry input') };
  });
  assert.deepEqual(typography.category, typography.navigation, 'Settings category tabs must match the shared navigation typography.');
  assert.equal(typography.provider.family, typography.navigation.family, 'Fields must inherit the UI font.');
  await mkdir('artifacts/markdown', { recursive: true });
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 580); view.emit('resized'); }, width);
    await new Promise(done => setTimeout(done, 300));
    assert.equal(await page.evaluate(() => innerWidth), width);
    await page.screenshot({ path: `artifacts/markdown/settings-${width}.png` });
    assert.ok(await page.locator('.settings-categories').evaluate(element => element.scrollWidth <= element.clientWidth));
  }
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  const autoHide = page.getByRole('checkbox', { name: 'Hide Ada when it loses focus', exact: true });
  await autoHide.uncheck();
  await until(async () => !await autoHide.isDisabled());
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8')).autoHide, false);
  await page.evaluate(() => window.ada.setKeepOpen(false));
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').blur());
  await new Promise(done => setTimeout(done, 900));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isVisible()), true);
  await page.screenshot({ path: 'artifacts/markdown/general.png' });
  await page.locator('.model-trigger').click();
  assert.equal(await page.locator('.ada-response strong').innerText(), 'Here are your ideas.');
  assert.equal(await page.getByRole('link', { name: 'Missing file', exact: true }).count(), 0);
  assert.equal(await page.locator('a[href^="javascript:"]').count(), 0);
  assert.equal(await page.evaluate(() => window.ada.openExternalLink('file:///C:/Windows/win.ini').then(() => false, () => true)), true);
  assert.equal(await page.evaluate(() => window.ada.setAutoHide('false').then(() => false, () => true)), true);
  await page.locator('.delivered-file .markdown-body h1').first().waitFor();
  await page.screenshot({ path: 'artifacts/markdown/chat.png' });
  await page.getByRole('link', { name: 'Your ideas shared with Ada', exact: true }).click();
  await until(() => desktop.windows().some(page => page.url().includes('?artifact=')));
  let view = desktop.windows().find(page => page.url().includes('?artifact='));
  await view.getByRole('heading', { name: 'Your ideas', exact: true }).waitFor();
  assert.equal(await view.locator('.markdown-body table td').first().innerText(), 'Reading');
  assert.match(await view.locator('.markdown-body pre code').innerText(), /const safe = true/);
  assert.equal(await view.locator('.markdown-body script, .markdown-body img, .markdown-body a[href^="javascript:"]').count(), 0);
  await view.getByRole('link', { name: 'More ideas', exact: true }).click();
  await until(() => desktop.windows().length >= 4);
  const moreView = desktop.windows().find(page => page !== view && page.url().includes('?artifact='));
  await moreView.getByRole('heading', { name: 'More ideas', exact: true }).waitFor();
  await moreView.getByRole('link', { name: 'Back to ideas', exact: true }).click();
  const savedPath = join(directory, 'copy.md');
  await desktop.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, savedPath);
  await view.getByRole('button', { name: 'Save a copy', exact: true }).click(); await view.getByText('Copy saved', { exact: true }).waitFor();
  assert.equal(await readFile(savedPath, 'utf8'), text);
  await page.getByRole('button', { name: 'Open ada-only-ideas.md', exact: true }).click();
  assert.equal(desktop.windows().filter(page => page.url().includes('?artifact=')).length, 2, 'Open reuses the rendered file window.');
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, { url, width }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).setSize(width, 580), { url: view.url(), width });
    await view.screenshot({ path: `artifacts/markdown/view-${width}.png` });
    assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.ok(artifactRequests.every(path => [file.path, more.path].includes(path)), 'Only delivered files are read.');
  await page.locator('.model-trigger').click(); await page.getByRole('tab', { name: 'Settings', exact: true }).click(); await page.getByRole('tab', { name: 'General', exact: true }).click();
  await autoHide.check(); await until(async () => !await autoHide.isDisabled());
  await desktop.evaluate(({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.show(); view.focus(); view.blur(); });
  await until(() => desktop.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isVisible()));
  await page.evaluate(() => window.ada.setAutoHide(false));
  await desktop.close(); desktop = undefined;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: packaged ? [] : [resolve('dist/desktop/main.cjs')], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  const reopened = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  assert.equal(await reopened.evaluate(async () => (await window.ada.state()).local.autoHide), false);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ typography, markdownReply: true, inlineFile: true, renderedOpen: true, relativeLinks: true, saveExact: true, autoHideOff: true, widths: [460, 760] }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
