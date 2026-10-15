import { _electron as electron } from 'playwright';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const directory = await mkdtemp(join(tmpdir(), 'Ada sharing '));
await build({ entryPoints: ['apps/server/src/work/shared-screen.ts'], outfile: join(directory, 'screen.cjs'), bundle: true, platform: 'node', format: 'cjs' });
const { SharedScreen } = createRequire(import.meta.url)(join(directory, 'screen.cjs'));
const screens = new SharedScreen(), instanceId = randomUUID(), token = randomBytes(32).toString('hex');
let frames = 0, starts = 0;
const messages = [];
const server = createServer(async (request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
  const url = new URL(request.url, 'http://localhost');
  const answer = value => { if (!response.destroyed) response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(value)); };
  try {
    if (url.pathname === '/v1/health') return answer({ version: 1, instanceId });
    if (url.pathname === '/v1/conversation' || url.pathname === '/v1/conversation/page') return answer({ version: 1, sequence: messages.length, messages });
    if (url.pathname === '/v1/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); return; }
    if (url.pathname === '/v1/screen/next') {
      const controller = new AbortController(); response.once('close', () => controller.abort());
      return answer(await screens.next(url.searchParams.get('id'), controller.signal));
    }
    let body = ''; for await (const chunk of request) body += chunk;
    const value = body ? JSON.parse(body) : undefined;
    if (url.pathname === '/v1/input') {
      const event = { kind: 'input.accepted', commandId: value.commandId, content: value.content, sequence: messages.length + 1, receivedAt: new Date().toISOString(), handling: 'pending' };
      messages.push(event); return answer(event);
    }
    if (url.pathname === '/v1/screen/start') { starts++; await new Promise(resolve => setTimeout(resolve, 500)); return answer(screens.start(value)); }
    if (url.pathname === '/v1/screen/stop') { screens.stop(value.id); return answer({}); }
    if (url.pathname === '/v1/screen/frame') { screens.deliver(value); frames++; return answer({}); }
    if (url.pathname === '/v1/screen/fail') { screens.fail(value.id, value.requestId); return answer({}); }
    response.statusCode = 503; answer({ message: 'No model in this fixture.' });
  } catch (error) { if (!response.destroyed) { response.statusCode = 503; answer({ message: String(error) }); } }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F10' }));
const env = { ...process.env, ADA_DATA_DIR: directory, ...(process.env.ADA_DESKTOP_ENTRY ? { ADA_NODE_PATH: process.execPath } : {}) }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch(process.env.ADA_DESKTOP_ENTRY ? { executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve(process.env.ADA_DESKTOP_ENTRY)], env } : { executablePath: resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada-screen-sharing', 'Ada.exe'), env });
  await desktop.firstWindow();
  let page;
  for (let index = 0; index < 100; index++) { page = desktop.windows().find(page => page.url() === 'ada://app/index.html'); if (page) break; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.ok(page); page.setDefaultTimeout(12000);
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  page.on('pageerror', error => console.error(error));
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await desktop.evaluate(async ({ BrowserWindow }) => {
    const fixture = new BrowserWindow({ width: 360, height: 240, x: 20, y: 20, title: 'Ada capture fixture', webPreferences: { backgroundThrottling: false } });
    await fixture.loadURL('data:text/html,<title>Ada capture fixture</title><body style="background:%23006090;color:white;font:28px Segoe UI">Disposable source <span id="count"></span><script>let n=0;window.ticker=setInterval(()=>document.getElementById("count").textContent=++n,100)</script>');
    const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
    main.show(); main.focus();
  });
  if (process.argv.includes('--expanded')) {
    await page.evaluate(()=>window.ada.expandTaskThread(true,true));
    await page.getByRole('button',{name:'Compact window',exact:true}).waitFor();
  }
  await page.getByRole('button', { name: 'Share screen or window', exact: true }).click();
  await page.getByRole('textbox', { name: 'Find a screen or window' }).fill('Ada capture fixture');
  await page.waitForFunction(() => innerHeight > 360, undefined, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.screen-source')?.getBoundingClientRect().bottom < innerHeight - 12);
  assert.equal(await page.locator('.composer').evaluate(element => Math.round(element.getBoundingClientRect().top)), 0, 'Focusing the picker during expansion preserves the composer position');
  await mkdir('tmp/desktop', { recursive: true });
  await page.getByRole('button', { name: 'Ada capture fixture', exact: true }).click();
  await page.getByText('Preparing screen sharing…', { exact: true }).waitFor();
  await page.screenshot({ path: 'tmp/desktop/screen-sharing-preparing.png' });
  await page.locator('.share-companion').waitFor();
  await page.waitForFunction(()=>innerWidth<=320&&innerHeight<=400);
  const compact = await desktop.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
    return { bounds: main.getBounds(), onTop: main.isAlwaysOnTop(), railVisible: BrowserWindow.getAllWindows().some(window => window.getTitle() === 'Ada navigation' && window.isVisible()) };
  });
  assert.ok(compact.bounds.width <= 320 && compact.bounds.height <= 400, 'Sharing changes Ada to a compact panel');
  assert.equal(compact.onTop, true);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').setAlwaysOnTop(false));
  await page.waitForFunction(() => document.querySelector('.share-companion'));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isAlwaysOnTop()), true, 'An active share restores a lost always-on-top state.');
  assert.equal(compact.railVisible, false);
  assert.equal(await page.evaluate(async () => { try { await navigator.mediaDevices.getUserMedia({ audio: true }); return false; } catch { return true; } }), true, 'Sharing does not grant microphone access');
  assert.equal(starts, 1); assert.equal(frames, 0, 'Starting a share does not request or upload an observation');
  assert.equal(await page.evaluate(() => document.querySelector('video').srcObject.getAudioTracks().length), 0);
  const first = await screens.observe(new AbortController().signal);
  assert.equal(first.share.name, 'Ada capture fixture'); assert.ok(first.frame.width > 0);
  const timeline=page.getByRole('slider', { name: 'Screen history', exact: true });
  await timeline.waitFor();
  await timeline.hover();
  await page.locator('.screen-history-preview img').waitFor();
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/screen-sharing-history.png' });
  assert.ok(await page.locator('.screen-history-ticks i[data-sent=true]').count()>0, 'The timeline marks actually uploaded frames.');
  await timeline.focus(); await page.keyboard.press('Home');
  assert.equal(await page.locator('.screen-history-preview img').evaluate(image=>image.complete && image.naturalWidth>0),true);
  assert.equal(await page.locator('.sharing-dot').count(), 1);
  const stopStyle = await page.getByRole('button', { name: 'Stop sharing', exact: true }).evaluate(button => ({ background: getComputedStyle(button).backgroundColor, color: getComputedStyle(button).color }));
  assert.deepEqual(stopStyle, { background: 'rgb(168, 39, 54)', color: 'rgb(255, 255, 255)' });
  assert.equal(await page.locator('.share-companion-status').count(), 0, 'The panel has no persistent status footer');
  await page.getByRole('textbox', { name: 'Message Ada' }).fill('Can you see this message?');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.locator('.share-companion-replies').locator('.share-owner-message').filter({ hasText: 'Can you see this message?' }).waitFor();
  await page.getByRole('textbox', { name: 'Message Ada' }).fill('A draft while sharing');
  assert.equal(await page.getByRole('textbox', { name: 'Message Ada' }).inputValue(), 'A draft while sharing');
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/screen-sharing-active.png', animations: 'disabled' });
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').focus());
  await new Promise(resolve => setTimeout(resolve, 900));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isVisible()), true, 'Sharing stays visible when another window has focus');
  const hidden = await screens.observe(new AbortController().signal);
  assert.notEqual(first.frame.jpeg, hidden.frame.jpeg, 'The panel receives fresh changing source frames');
  await desktop.evaluate(async ({ BrowserWindow }) => { await BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').webContents.executeJavaScript('clearInterval(window.ticker)'); });
  await new Promise(resolve => setTimeout(resolve, 1200));
  const still = await screens.observe(new AbortController().signal);
  assert.ok(still.frame.jpeg.length > 0, 'An unchanged screen can still provide a current frame');
  if (process.argv.includes('--lifecycle')) {
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').setSize(560, 360));
    await page.waitForTimeout(350);
    const resized = await screens.observe(new AbortController().signal);
    assert.notEqual(resized.frame.width / resized.frame.height, still.frame.width / still.frame.height, 'A selected source resize produces the updated aspect ratio');
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').minimize());
    await page.waitForTimeout(350);
    await assert.rejects(screens.observe(new AbortController().signal), /unavailable|No screen|sharing/i, 'A minimized source does not masquerade as a fresh visible capture');
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').restore());
    await page.waitForTimeout(350);
    const restoredSource = await screens.observe(new AbortController().signal);
    assert.ok(restoredSource.frame.jpeg.length > 0, 'Restoring the same source makes fresh observation available');
  }
  const beforeHistory = frames;
  for (const color of ['#c82828', '#285ac8', '#ffffff']) {
    await desktop.evaluate(async ({ BrowserWindow }, color) => { await BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').webContents.executeJavaScript(`document.body.style.background=${JSON.stringify(color)}`); }, color);
    await new Promise(resolve => setTimeout(resolve, 1400));
  }
  assert.equal(frames, beforeHistory, 'Local history sampling does not upload idle frames');
  const sequence = await screens.observe(new AbortController().signal, true);
  assert.ok(sequence.frame.history?.length >= 2, 'A message receives different unsent scenes before the latest frame');
  assert.ok(sequence.frame.history.length > 3 && sequence.frame.history.length <= 240, 'History carries more than three meaningful prior scenes.');
  assert.ok(sequence.frame.history.every(frame => Date.parse(frame.presentedAt) < Date.parse(sequence.frame.presentedAt)));
  await new Promise(resolve => setTimeout(resolve, 200));
  const unchanged = await screens.observe(new AbortController().signal, true);
  const sentTimes=new Set(sequence.frame.history.map(frame=>frame.presentedAt));
  assert.ok((unchanged.frame.history??[]).every(frame=>!sentTimes.has(frame.presentedAt)), 'Acknowledged images are not resent; remaining unsent scenes can follow.');
  assert.ok(unchanged.frame.jpeg.length > 0, 'The latest static frame is always included');

  await page.getByRole('button', { name: 'Stop sharing' }).click();
  await page.locator('.composer').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), 'A draft while sharing');
  for(let attempt=0;attempt<60;attempt++) {
    if(await desktop.evaluate(({BrowserWindow})=>!BrowserWindow.getAllWindows().find(window=>window.webContents.getURL()==='ada://app/index.html').isAlwaysOnTop()))break;
    await page.waitForTimeout(25);
  }
  const restored = await desktop.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
    return { bounds: main.getBounds(), onTop: main.isAlwaysOnTop(), railVisible: BrowserWindow.getAllWindows().some(window => window.getTitle() === 'Ada navigation' && window.isVisible()) };
  });
  assert.ok(restored.bounds.width >= 460, 'Ada restores the regular window width');
  if(process.argv.includes('--expanded')) {
    await page.evaluate(()=>window.ada.fitContent(180,true,'expanded-sharing-restore'));
    const bounds=await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(window=>window.webContents.getURL()==='ada://app/index.html').getBounds());
    assert.equal(bounds.width,1040);assert.equal(bounds.height,900,'Stopping sharing retains expanded mode when content changes.');
    await page.evaluate(()=>window.ada.expandTaskThread(false,true));
  }
  assert.equal(restored.onTop, false);
  assert.equal(restored.railVisible, true);
  await page.waitForFunction(() => !document.querySelector('video'));
  for (let index = 0; index < 50 && screens.state(); index++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(screens.state(), null);
  await assert.rejects(screens.observe(new AbortController().signal), /No screen/);
  await page.getByRole('button', { name: 'Share screen or window', exact: true }).click();
  await page.getByRole('button', { name: 'Ada capture fixture', exact: true }).click();
  await page.locator('.share-companion').waitFor();
  await page.reload();
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  assert.equal(await page.locator('video').count(), 0, 'Reload does not silently resume sharing');
  for (let index = 0; index < 50 && screens.state(); index++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(screens.state(), null, 'Renderer navigation revokes the server share');
  await page.getByRole('button', { name: 'Share screen or window', exact: true }).click();
  await page.getByRole('button', { name: 'Ada capture fixture', exact: true }).click();
  await page.locator('.share-companion').waitFor();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada capture fixture').destroy());
  await page.locator('.share-companion').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('video').count(), 0);
  console.log('Compact sharing panel, focus persistence, fresh on-demand frames, no audio, no idle uploads, Stop and source closure passed.');
} catch (error) {
  const page = desktop?.windows().find(page => page.url() === 'ada://app/index.html');
  console.error(await page?.locator('body').innerText());
  throw error;
} finally {
  screens.close(); if (desktop) await desktop.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada sharing '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
