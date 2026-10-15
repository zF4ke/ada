import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const dataDirectory = await mkdtemp(join(tmpdir(), 'Ada desktop café '));
const screenshotDirectory = resolve('tmp/desktop');
await mkdir(screenshotDirectory, { recursive: true });
// The owner installation can stay open with its own global shortcut.
await mkdir(join(dataDirectory, 'desktop'), { recursive: true });
await writeFile(join(dataDirectory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F11' }));
const executablePath = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada', 'Ada.exe');
const env = { ...process.env, ADA_DATA_DIR: dataDirectory };
delete env.ELECTRON_RUN_AS_NODE;
delete env.OPENROUTER_API_KEY;
let desktop;
let desktopProcess;
let rail;
let lastServerPid;
const descriptor = async () => JSON.parse(await readFile(join(dataDirectory, 'connection.json'), 'utf8'));
const launch = async () => {
  const launched = await electron.launch({ executablePath, env, timeout: 30_000 });
  desktopProcess = launched.process();
  return launched;
};
async function closeDesktop() {
  if (!desktop) return;
  const running = desktop;
  desktop = undefined;
  const child = desktopProcess;
  if (child.exitCode !== null || child.signalCode !== null) return;
  // Observe actual process exit; the application intentionally keeps a detached server.
  const exited = new Promise(resolveExit => child.once('exit', resolveExit));
  const heldOpen = await running.evaluate(({ app, BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    app.quit();
    app.quit();
    view.close();
    return !view.isDestroyed();
  });
  assert.equal(heldOpen, true, 'Repeated quit/close must wait for pending persistence');
  let forced = false;
  const timer = setTimeout(() => { forced = true; child.kill(); }, 10_000);
  try { await exited; } finally { clearTimeout(timer); }
  assert.equal(forced, false, 'Desktop must exit without forced termination');
}
async function until(predicate) {
  const deadline = Date.now() + 30_000;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error('Desktop state did not arrive.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
async function connectPage() {
  await desktop.firstWindow();
  const deadline = Date.now() + 10000;
  while (!desktop.windows().some(view => view.url() === 'ada://app/index.html')) {
    if (Date.now() > deadline) throw new Error('Main window did not load');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const page = desktop.windows().find(view => view.url() === 'ada://app/index.html');
  rail = desktop.windows().find(view => view.url().endsWith('?navigation'));
  // Functional clicks must not race the native spring. test-layout exercises native resize interruption.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  assert.equal(await page.evaluate(async () => (await window.ada.state()).connection), 'connected');
  lastServerPid = (await descriptor()).pid;
  return page;
}
try {
  desktop = await launch();
  let page = await connectPage();
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  assert.equal(await page.evaluate(async () => 'token' in await window.ada.state()), false);
  await until(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds().height < 140));
  assert.equal(await desktop.evaluate(({ BrowserWindow, screen }) => { const bounds = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds(); const area = screen.getDisplayMatching(bounds).workArea; return bounds.y < area.y + area.height * .3; }), true, 'Ada initially opens in the upper third');
  assert.equal(await page.getByLabel('Message', { exact: true }).evaluate(field => document.activeElement === field), true);
  const centered = await page.getByRole('button', { name: 'Hide Ada' }).evaluate(button => {
    const control = button.getBoundingClientRect();
    const icon = button.querySelector('svg').getBoundingClientRect();
    return Math.abs(control.x + control.width / 2 - icon.x - icon.width / 2) < .5 && Math.abs(control.y + control.height / 2 - icon.y - icon.height / 2) < .5;
  });
  assert.equal(centered, true, 'Close icon is centered geometrically');
  assert.equal(await page.getByLabel('Message', { exact: true }).getAttribute('placeholder'), 'Message Ada…');
  const draggedFile = join(dataDirectory, 'dragged.txt');
  await writeFile(draggedFile, 'A local file for the drop check.');
  await page.evaluate(() => { const input = document.createElement('input'); input.type = 'file'; input.id = 'drop-fixture'; document.body.append(input); });
  await page.locator('#drop-fixture').setInputFiles(draggedFile);
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(document.querySelector('#drop-fixture').files[0]);
    document.querySelector('.workspace').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
    document.querySelector('#drop-fixture').remove();
  });
  const removeDroppedFile = page.getByRole('button', { name: 'Remove dragged.txt', exact: true });
  await removeDroppedFile.waitFor();
  await until(() => page.evaluate(async () => (await window.ada.state()).local.draftAttachments?.some(item => item.name === 'dragged.txt')));
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '', 'A file drop creates an attachment without changing the message text.');
  await removeDroppedFile.click();
  await until(() => page.locator('.composer .attachment-chip').count().then(count => count === 0));
  await page.screenshot({ path: join(screenshotDirectory, 'empty.png') });
  await page.getByLabel('Message', { exact: true }).fill('A note that survives reopening. Café 日本語.');
  await until(() => page.evaluate(async () => (await window.ada.state()).local.draft === document.querySelector('textarea').value));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A note that survives reopening. Café 日本語.');
  await page.getByRole('button', { name: 'Save message', exact: true }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.messages.length === 1));
  await page.getByLabel('Message', { exact: true }).fill('This unfinished draft stays with me.');
  await until(() => page.evaluate(async () => (await window.ada.state()).local.draft === document.querySelector('textarea').value));
  await page.getByRole('button', { name: 'Hide Ada' }).click();
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').isVisible()), false);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').show());
  await page.screenshot({ path: join(screenshotDirectory, 'conversation.png') });
  const pin = page.getByRole('button', { name: 'Keep Ada on top' });
  const controls = await page.locator('.model-bar-actions .icon-button').evaluateAll(buttons => buttons.map(button => ({ width: button.getBoundingClientRect().width, left: button.getBoundingClientRect().left, right: button.getBoundingClientRect().right })));
  assert.ok(controls.every(control => control.width >= 32), 'Context controls keep a full hit target');
  assert.ok(controls.slice(1).every((control, index) => control.left - controls[index].right >= 6), 'Context controls have visible separation');
  await pin.click();
  await until(() => page.getByRole('button', { name: 'Unpin Ada' }).getAttribute('aria-pressed').then(value => value === 'true'));
  assert.match(await page.getByRole('button', { name: 'Unpin Ada' }).evaluate(button => getComputedStyle(button).backgroundColor), /rgba?\(/);
  await page.screenshot({ path: join(screenshotDirectory, 'pin-active.png') });
  await page.getByRole('button', { name: 'Unpin Ada' }).click();
  await until(() => page.getByRole('button', { name: 'Keep Ada on top' }).getAttribute('aria-pressed').then(value => value === 'false'));
  const firstConnection = await descriptor();
  console.log('Capture, draft reload, and dismissal passed. Closing desktop.');
  await closeDesktop();
  console.log('Desktop exited; checking detached server.');
  const health = await fetch(`http://127.0.0.1:${firstConnection.port}/v1/health`, { headers: { Authorization: `Bearer ${firstConnection.token}` }, signal: AbortSignal.timeout(5000) });
  assert.equal(health.status, 200, 'Server outlives the desktop');
  desktop = await launch(); page = await connectPage();
  assert.equal((await descriptor()).pid, firstConnection.pid, 'Reopening reuses the coordinator');
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'This unfinished draft stays with me.');
  await desktop.evaluate(async ({ BrowserWindow }) => {
    const other = new BrowserWindow({ width: 320, height: 180, title: 'Ada focus test' });
    await other.loadURL('data:text/html,<title>Other window</title>');
    other.show(); other.focus();
  });
  await until(() => desktop.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').isVisible()));
  await desktop.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(view => view.getTitle() === 'Other window')?.close();
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    view.show(); view.focus();
  });
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'This unfinished draft stays with me.');
  await page.getByRole('button', { name: 'Keep Ada on top' }).click();
  await until(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').isAlwaysOnTop()));
  await page.getByRole('button', { name: 'Unpin Ada' }).click();
  await page.locator('.model-trigger').click();
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.getByRole('button', { name: 'Record shortcut to open Ada' }).click();
  await page.getByRole('button', { name: 'Record shortcut to open Ada' }).evaluate(button => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12', code: 'F12', ctrlKey: true, altKey: true, shiftKey: true, bubbles: true })));
  await until(() => page.evaluate(async () => (await window.ada.state()).local.shortcut === 'Control+Alt+Shift+F12'));
  assert.equal(await desktop.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+F12')), true);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').hide());
  const shortcutProbe = join(dataDirectory, 'fixture-shortcut.ps1');
  await writeFile(shortcutProbe, `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AdaTestKeyboard {
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
}
'@
[AdaTestKeyboard]::keybd_event(0x11,0,0,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x12,0,0,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x10,0,0,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x7B,0,0,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x7B,0,2,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x10,0,2,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x12,0,2,[UIntPtr]::Zero)
[AdaTestKeyboard]::keybd_event(0x11,0,2,[UIntPtr]::Zero)
`);
  execFileSync('powershell.exe', ['-NoProfile', '-File', shortcutProbe]);
  await until(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').isVisible()));
  console.log('The isolated global shortcut opened Ada from the desktop.');
  await page.getByRole('button', { name: 'Record shortcut to open Ada' }).click();
  await page.getByRole('button', { name: 'Record shortcut to open Ada' }).evaluate(button => button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', metaKey: true, bubbles: true })));
  await page.getByText('Windows-key shortcuts are reserved by Windows. Use Ctrl or Alt.', { exact: true }).waitFor();
  await page.keyboard.press('Control+Alt+F9');
  await until(() => page.evaluate(async () => (await window.ada.state()).local.shortcut === 'Control+Alt+F9'));
  assert.equal(await desktop.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+F9')), true);
  await page.evaluate(() => window.ada.setShortcut('Control+Alt+Shift+F11'));
  // Blur behavior is already checked. Keep later recovery and capture checks
  // visible when Windows changes native focus while restarting the server.
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.getByLabel('Message', { exact: true }).focus();
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 1);
  process.kill(firstConnection.pid);
  await until(() => page.evaluate(async () => (await window.ada.state()).connection !== 'connected'));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  const restarted = await descriptor(); lastServerPid = restarted.pid;
  assert.notEqual(restarted.instanceId, firstConnection.instanceId);
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 1);
  await page.getByRole('button', { name: 'Save message', exact: true }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.messages.length === 2));
  await until(() => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds().height > 180));
  const layout = await page.evaluate(() => {
    const input = document.querySelector('textarea').getBoundingClientRect();
    const messages = [...document.querySelectorAll('.message')];
    return { inputTop: input.top, firstMessageTop: messages[0].getBoundingClientRect().top,
      separated: messages.every(message => getComputedStyle(message).borderTopWidth === '1px'),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
  assert.ok(layout.inputTop < layout.firstMessageTop);
  assert.equal(layout.separated, true);
  assert.equal(layout.overflow, false);
  await until(() => page.evaluate(() => {
    const history = document.querySelector('.conversation');
    return history.scrollHeight <= history.clientHeight + 1;
  }));
  await page.screenshot({ path: join(screenshotDirectory, 'recovered.png') });
  await page.locator('.message').first().hover();
  await page.getByRole('button', { name: 'Inspect saved source', exact: true }).first().click();
  await page.getByRole('region', { name: 'Source details' }).waitFor();
  await page.getByRole('region', { name: 'Source details' }).getByText('A note that survives reopening. Café 日本語.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Close source details', exact: true }).evaluate(button => document.activeElement === button), true);
  await page.screenshot({ path: join(screenshotDirectory, 'source-inspector.png') });
  await page.keyboard.press('Escape');
  await until(() => page.getByRole('region', { name: 'Source details' }).count().then(count => count === 0));
  assert.equal(await page.getByRole('button', { name: 'Inspect saved source', exact: true }).first().evaluate(button => document.activeElement === button), true);
  await page.locator('.message').first().hover();
  await page.locator('.message').first().hover();
  await page.getByRole('button', { name: 'Dismiss saved input', exact: true }).first().click();
  await until(() => page.locator('.message').count().then(count => count === 1));
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 2, 'Dismissing changes the view, not the saved source');
  await page.reload();
  await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).waitFor();
  assert.equal(await page.locator('.message').count(), 1, 'Dismissal survives renderer reload');
  await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
  await until(() => page.locator('.conversation .message').count().then(count => count === 0));
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 2, 'Bulk dismissal keeps saved sources');
  const nativeImage = await desktop.evaluate(async ({ desktopCapturer, BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1500, height: 1000 } });
    return sources.find(source => source.id === view.getMediaSourceId())?.thumbnail.toPNG().toString('base64');
  });
  if (nativeImage) await writeFile(join(screenshotDirectory, 'native.png'), Buffer.from(nativeImage, 'base64'));
  // Test only our own window against controlled desktop colors; no user content is captured.
  for (const [name, color] of [['warm', '#efbb79'], ['cool', '#385ece']]) {
    await desktop.evaluate(async ({ BrowserWindow }, backdropColor) => {
      const view = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada');
      const bounds = view.getBounds();
      const backdrop = new BrowserWindow({ ...bounds, x: bounds.x - 92, y: bounds.y - 24, width: bounds.width + 116, height: bounds.height + 48,
        title: 'Ada test backdrop', frame: false, backgroundColor: backdropColor, webPreferences: { sandbox: true } });
      await backdrop.loadURL('data:text/html,<html><title>Ada test backdrop</title></html>');
      backdrop.setBackgroundColor(backdropColor);
      backdrop.setAlwaysOnTop(true);
      view.setAlwaysOnTop(true); view.show(); view.moveTop(); view.focus();
    }, color);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(screenshotDirectory, `glass-${name}.png`) });
    const composed = await desktop.evaluate(async ({ BrowserWindow, desktopCapturer, screen, nativeTheme }) => {
      const view = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada');
      const ownerBounds = view.getBounds();
      const railBounds = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada navigation').getBounds();
      const bounds = { x: railBounds.x, y: ownerBounds.y, width: ownerBounds.x + ownerBounds.width - railBounds.x, height: Math.max(ownerBounds.height, railBounds.height) };
      const display = screen.getDisplayMatching(bounds);
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: {
        width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } });
      const source = sources.find(source => source.display_id === String(display.id));
      if (!source) throw new Error('No display available for backdrop verification');
      const scale = source.thumbnail.getSize().width / display.size.width;
      return { reducedTransparency: nativeTheme.prefersReducedTransparency,
        image: source.thumbnail.crop({ x: Math.round((bounds.x - display.bounds.x) * scale), y: Math.round((bounds.y - display.bounds.y) * scale),
          width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }).toPNG().toString('base64') };
    });
    await writeFile(join(screenshotDirectory, `composed-${name}.png`), Buffer.from(composed.image, 'base64'));
    console.log(`Native backdrop ${name}: reduced transparency ${composed.reducedTransparency}`);
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Ada test backdrop')?.destroy());
  }
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setAlwaysOnTop(false));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByLabel('Message', { exact: true }).fill('Line one\nLine two\nLine three');
  await until(() => page.evaluate(async () => (await window.ada.state()).local.draft === document.querySelector('textarea').value));
  assert.equal(await page.getByLabel('Message', { exact: true }).evaluate(field => field.scrollHeight <= field.clientHeight), true);
  await page.getByLabel('Message', { exact: true }).evaluate(field => { field.focus(); field.setSelectionRange(5, 8); });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const heights = await page.evaluate(async () => {
    const heights = [], sampling = (async () => { for (let frame = 0; frame < 75; frame++) { await new Promise(requestAnimationFrame); heights.push(innerHeight); } })();
    for (let index = 0; index < 9; index++) await window.ada.submit(`History fixture ${index}: ${'A longer message to verify wrapping and scrolling. '.repeat(4)}`);
    await sampling; return heights;
  });
  assert.ok(new Set(heights).size > 3, 'New messages grow the native window through intermediate spring frames');
  assert.ok(Math.max(...heights) <= 620, 'Automatic growth stops at the window limit');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.messages.length === 11));
  assert.deepEqual(await page.getByLabel('Message', { exact: true }).evaluate(field => [field.selectionStart, field.selectionEnd]), [5, 8]);
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Line one\nLine two\nLine three');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(460, 500));
  await until(() => page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
  assert.equal(await page.evaluate(() => {
    const history = document.querySelector('.conversation');
    return history.scrollHeight > history.clientHeight;
  }), true);
  await page.screenshot({ path: join(screenshotDirectory, 'narrow-history.png') });
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(680, 500));
  await page.getByRole('button', { name: 'Free models', exact: false }).click();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor();
  const selectedModel = page.getByRole('radio', { name: /Free models/ });
  await selectedModel.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.getByRole('radio', { name: /GLM 5.3 Flash/ }).evaluate(button => document.activeElement === button), true);
  await page.screenshot({ path: join(screenshotDirectory, 'model-picker.png') });
  const modelRows = page.getByRole('dialog', { name: /^(Models|Settings)$/ }).getByRole('radio');
  for (const name of ['GPT-6-Astra', 'GPT-6-Luna', 'GPT-6.1-Sol']) assert.equal(await modelRows.filter({ hasText: name }).count(), 1);
  assert.equal(await modelRows.filter({ hasText: 'GPT-6-Sol' }).count(), 0, 'Retired Sol is absent');
  for (const row of await modelRows.all()) {
    if (await row.getAttribute('data-model') === 'local/model') continue;
    assert.equal(await row.locator('.brand-icon img').count(), 1, 'Every model row has its maker logo');
    await until(() => row.locator('.brand-icon img').evaluate(image => image.complete && image.naturalWidth > 0));
  }
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  const connectionLogo = page.getByRole('region', { name: 'OpenRouter connection', exact: true }).locator('.brand-icon img');
  assert.equal(await connectionLogo.count(), 1, 'The connection has its provider logo');
  await until(() => connectionLogo.evaluate(image => image.complete && image.naturalWidth > 0));
  await page.locator('.model-trigger').click(); await page.locator('.model-panel').waitFor({ state: 'detached' }); await page.locator('.model-trigger').click();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(460, 600));
  await until(() => page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
  await page.screenshot({ path: join(screenshotDirectory, 'model-picker-narrow.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  const taskConnection = await descriptor();
  const command = { commandId: randomUUID(), taskId: randomUUID(), kind: 'start', goal: 'Verify task controls', model: 'openrouter/free' };
  const started = await fetch(`http://127.0.0.1:${taskConnection.port}/v1/tasks/command`, { method: 'POST',
    headers: { Authorization: `Bearer ${taskConnection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
  assert.equal(started.status, 200);
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.tasks?.[0]?.status === 'waiting'));
  await until(() => rail.locator('.rail-task-count').textContent().then(value => value === '1'));
  assert.equal(await rail.getByRole('button', { name: 'Tasks', exact: true }).getAttribute('aria-description'), '1 open');
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  const taskRow = page.getByRole('list', { name: 'Tasks', exact: true }).locator('.task-row');
  await taskRow.locator('.disclosure-trigger').click();
  await taskRow.getByRole('button', { name: 'Discuss this task', exact: true }).click();
  await until(() => page.evaluate(async () => Boolean((await window.ada.state()).local.draftTargetId)));
  assert.equal(await page.locator('.task-target').innerText(), command.goal);
  await page.reload();
  await page.getByRole('button', { name: 'Clear task target', exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => (await window.ada.state()).local.draftTargetId), command.taskId);
  await page.getByRole('button', { name: 'Clear task target', exact: true }).click();
  await until(() => page.evaluate(async () => !(await window.ada.state()).local.draftTargetId));
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await taskRow.locator('.disclosure-trigger').click();
  await page.screenshot({ path: join(screenshotDirectory, 'task-waiting.png') });
  await taskRow.getByRole('button', { name: 'Stop task', exact: true }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.tasks?.[0]?.status === 'stopped'));
  await until(() => rail.locator('.rail-task-count').count().then(count => count === 0));
  await page.reload();
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByRole('list', { name: 'Tasks', exact: true }).waitFor();
  assert.equal(await page.locator('.task-status').textContent(), 'Stopped');
  await page.getByRole('button', { name: 'Continue task', exact: true }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.tasks?.[0]?.status === 'waiting'));
  await page.getByRole('button', { name: 'Stop task', exact: true }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.tasks?.[0]?.status === 'stopped' && !(await window.ada.state()).local.controls?.length));
  await rail.getByRole('button', { name: 'Costs', exact: true }).click();
  await page.getByText('Total recorded', { exact: true }).waitFor();
  assert.equal(await page.getByRole('alert').count(), 0, 'Costs loads through the real authenticated server and preload');
  await page.getByLabel('Message', { exact: true }).fill('A note sent while viewing costs.');
  await page.getByLabel('Message', { exact: true }).press('Enter');
  await page.getByRole('list', { name: 'Conversation', exact: true }).waitFor();
  await page.getByText('A note sent while viewing costs.', { exact: true }).waitFor();
  await rail.waitForFunction(() => document.querySelector('[aria-current]')?.getAttribute('aria-label') === 'Conversation');
  console.log('Task status, durable stop/continue, and renderer reload passed.');
  console.log('Packaged Windows checks passed: native loading, capture, draft reload, dismissal, desktop relaunch, detached server, server crash recovery, isolated renderer.');
} finally {
  await closeDesktop();
  try { lastServerPid = (await descriptor()).pid; } catch { /* Startup may have failed. */ }
  if (lastServerPid) { try { process.kill(lastServerPid); } catch { /* Already stopped. */ } }
  assert.equal(dirname(resolve(dataDirectory)), resolve(tmpdir()));
  assert.ok(basename(dataDirectory).startsWith('Ada desktop café '));
  await rm(dataDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
