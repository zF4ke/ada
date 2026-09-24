import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

// Use the actual renderer and native window against an unavailable-model server.
// This isolates the two reported layout failures from external provider availability.
const directory = await mkdtemp(join(tmpdir(), 'Ada layout '));
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401); response.end(); return; }
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/v1/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); return; }
  response.setHeader('Content-Type', 'application/json');
  if (path === '/v1/health') response.end(JSON.stringify({ version: 1, instanceId }));
  else if (path === '/v1/conversation') response.end(JSON.stringify({ version: 1, sequence: 0, messages: [] }));
  else { response.writeHead(503); response.end(JSON.stringify({ message: 'Model settings are unavailable.' })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada', 'Ada.exe'), env });
  const page = await desktop.firstWindow();
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.getByRole('button', { name: /Qwen 3.8 27B/ }).click();
  await page.getByRole('alert').waitFor();
  await page.waitForTimeout(350);
  await desktop.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0];
    view.emit('will-resize'); view.setSize(680, 800); view.emit('resized');
  });
  await page.waitForTimeout(350);
  const geometry = await page.evaluate(() => {
    const panel = document.querySelector('.model-panel').getBoundingClientRect();
    const notice = document.querySelector('.model-panel .inline-notice').getBoundingClientRect();
    const account = document.querySelector('.model-account').getBoundingClientRect();
    return { errorInset: Math.round(notice.left - account.left), unusedHeight: Math.round(innerHeight - panel.bottom), panelHeight: Math.round(panel.height), viewport: innerHeight };
  });
  console.log(JSON.stringify(geometry));
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/layout-resize.png' });
  assert.ok(Math.abs(geometry.errorInset) <= 1, 'Error aligns with adjacent settings content');
  assert.ok(Math.abs(geometry.unusedHeight) <= 1, 'Settings content fills a manually enlarged window');
  console.log('Model error alignment and manual resize passed.');
} finally {
  if (desktop) await desktop.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada layout '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
