import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada attachment UI '));
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), messages = [];
const server = createServer(async (request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
  const url = new URL(request.url, 'http://localhost');
  const answer = value => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') return answer({ version: 1, instanceId });
  if (url.pathname === '/v1/conversation' || url.pathname === '/v1/conversation/page') return answer({ version: 1, sequence: messages.length, messages });
  if (url.pathname === '/v1/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); return; }
  let body = ''; for await (const chunk of request) body += chunk;
  if (url.pathname === '/v1/input') {
    const command = JSON.parse(body);
    const event = { ...command, kind: 'input.accepted', sequence: messages.length + 1, receivedAt: new Date().toISOString(), handling: 'pending' };
    messages.push(event); return answer(event);
  }
  response.statusCode = 503; answer({ message: 'No model in this fixture.' });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: ['dist/desktop/main.cjs'], env });
  await desktop.firstWindow();
  let page;
  for (let index = 0; index < 100; index++) { page = desktop.windows().find(page => page.url() === 'ada://app/index.html'); if (page) break; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.ok(page);
  await page.waitForSelector('#input:not([disabled])');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await desktop.evaluate(async ({ clipboard }) => { globalThis.savedClipboard = await clipboard.read(); });
  await page.locator('#input').fill('Review these attachments');
  // DOM drop covers browser-generated files which have no native file path.
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 240;
    const context = canvas.getContext('2d'); context.fillStyle = '#39576b'; context.fillRect(0, 0, 480, 240);
    context.fillStyle = '#c4e6ec'; context.font = '34px sans-serif'; context.fillText('Attachment preview', 36, 134);
    return new Promise(resolve => canvas.toBlob(blob => {
      const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'Ocean.png', { type: 'image/png' }));
      transfer.items.add(new File(['A short note.'], 'Notes.txt', { type: 'text/plain' }));
      document.querySelector('.workspace').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })); resolve();
    }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.composer .attachment-chip').length === 2 && !document.querySelector('.attachment-saving'));
  const saved = await page.evaluate(() => window.ada.state());
  assert.equal(saved.local.draftAttachments.length, 2);
  await page.reload(); await page.waitForSelector('.composer .attachment-image');
  assert.equal(await page.locator('#input').inputValue(), 'Review these attachments');
  const imageButton = page.locator('.composer .attachment-image .attachment-name').first();
  await imageButton.hover();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.attachment-preview').count(), 0, 'Hover must not open the preview');
  for (const target of [imageButton.locator('span'), imageButton.locator('svg'), imageButton]) {
    await target.click();
    await page.waitForSelector('.attachment-preview img');
    await target.click();
    assert.equal(await page.locator('.attachment-preview').count(), 0, 'A second click must close the preview');
  }
  await imageButton.click({ position: { x: 2, y: 2 } });
  await page.waitForSelector('.attachment-preview img');
  await new Promise(resolve => setTimeout(resolve, 500));
  const geometry = await page.locator('.attachment-preview').evaluate(node => ({ bottom: node.getBoundingClientRect().bottom, height: innerHeight }));
  assert.ok(geometry.bottom <= geometry.height, 'Preview must fit the native window');
  await mkdir('tmp/attachments', { recursive: true });
  await page.screenshot({ path: 'tmp/attachments/preview.png' });
  await page.locator('.composer .attachment-name').first().focus();
  await page.keyboard.press('Escape');
  await page.locator('#input').focus();
  await desktop.evaluate(async ({ clipboard }) => { await clipboard.writeText(' pasted text'); });
  await page.keyboard.press('End'); await page.keyboard.press('Control+V');
  assert.match(await page.locator('#input').inputValue(), /pasted text/);
  // Windows file-drop clipboard, as produced by Explorer's Copy command.
  const copied = join(directory, 'Explorer.txt'); await writeFile(copied, 'Copied from Explorer');
  execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $files = New-Object System.Collections.Specialized.StringCollection; [void]$files.Add($env:ADA_CLIPBOARD_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($files)"], { env: { ...process.env, ADA_CLIPBOARD_FILE: copied }, windowsHide: true });
  await page.locator('#input').focus(); await page.keyboard.press('Control+V');
  await page.waitForFunction(() => document.querySelectorAll('.composer .attachment-chip').length === 3 && !document.querySelector('.attachment-saving'));
  await page.getByRole('button', { name: 'Remove Notes.txt', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.composer .attachment-chip').length === 2 && !document.querySelector('.attachment-saving'));
  const imageData = await page.locator('.composer .attachment-backdrop').first().getAttribute('src');
  await desktop.evaluate(async ({ clipboard, ClipboardItem }, imageData) => {
    const bytes = Buffer.from(imageData.split(',')[1], 'base64');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
  }, imageData);
  await page.locator('#input').focus(); await page.keyboard.press('Control+V');
  await page.waitForFunction(() => document.querySelectorAll('.composer .attachment-chip').length === 3 && !document.querySelector('.attachment-saving'));
  await page.getByRole('button', { name: 'Save message', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.composer .attachment-chip').length === 0 && document.querySelectorAll('.messages .attachment-chip').length === 3);
  await page.waitForFunction(() => window.ada.state().then(state => state.local.outbox.length === 0));
  assert.equal(messages[0].attachments.length, 3);
  assert.equal((await readFile(messages[0].attachments[1].path)).toString(), 'Copied from Explorer');
  console.log('Attachment drop, preview geometry, draft reload, text paste, image paste, Explorer paste, removal and send passed.');
} finally {
  if (desktop) {
    await desktop.evaluate(async ({ clipboard }) => { if (globalThis.savedClipboard) await clipboard.write(globalThis.savedClipboard); }).catch(() => {});
    await desktop.close();
  }
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada attachment UI '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
