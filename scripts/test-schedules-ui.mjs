import { _electron as electron } from 'playwright';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const artifacts = resolve('artifacts/schedules'); await mkdir(artifacts, { recursive: true });
const helper = join(artifacts, 'seed.cjs');
await build({ stdin: { contents: "export { Persistence } from './apps/server/src/persistence.ts';", resolveDir: process.cwd() },
  bundle: true, platform: 'node', target: 'node24', format: 'cjs', outfile: helper, external: ['better-sqlite3', 'sqlite-vec'], define: { __dirname: JSON.stringify(resolve('dist/server')) } });
const { Persistence } = createRequire(import.meta.url)(helper);
const data = await mkdtemp(join(tmpdir(), 'Ada schedules UI ')), persistence = new Persistence(join(data, 'ada.sqlite')); await persistence.ready;
const sourceCommandId = randomUUID();
await persistence.accept({ version: 1, conversationId: 'main', commandId: sourceCommandId, content: 'Explicit scheduling fixture.' });
const create = (text, localTime, recurrence) => persistence.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', {
  kind: 'reminder', text, localTime, timeZone: 'Europe/Lisbon', ...(recurrence ? { recurrence } : {}),
});
await create('Review the quarterly report.', '2099-09-30T10:00:00', { frequency: 'monthly', interval: 1 });
await create('A reminder that survived a missed time.', '2020-09-30T10:00:00');
await persistence.close();
await mkdir(join(data, 'desktop'), { recursive: true });
await writeFile(join(data, 'desktop', 'input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env, timeout: 30000 });
try {
  await desktop.firstWindow();
  await backgroundDesktop(desktop);
  const deadline = Date.now() + 30000;
  while (!desktop.windows().some(page => page.url() === 'ada://app/index.html')) { assert.ok(Date.now() < deadline); await new Promise(resolveWait => setTimeout(resolveWait, 50)); }
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.getByRole('button', { name: 'Keep Ada on top', exact: true }).click();
  await page.evaluate(() => window.ada.navigate('tasks'));
  await page.getByRole('tab', { name: 'Scheduled', exact: true }).click();
  await page.getByRole('heading', { name: /^Scheduled/ }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Scheduled/ }).count(), 0);
  await page.getByText('Review the quarterly report.', { exact: true }).waitFor();
  const reminder = page.locator('.scheduled-reminder'); await reminder.waitFor();
  assert.equal(await reminder.locator('p').textContent(), 'A reminder that survived a missed time.');
  const row = page.locator('.schedule-row').first();
  await row.getByRole('button', { name: /Review the quarterly report/ }).click();
  await row.getByRole('button', { name: 'Pause', exact: true }).click();
  await row.getByText('Paused', { exact: true }).waitFor();
  await row.getByRole('button', { name: 'Resume', exact: true }).click();
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await row.getByLabel('What to remember', { exact: true }).fill('Review the updated quarterly report.');
  await row.getByLabel('Local date and time').fill('2099-10-01T11:15');
  await row.getByLabel('Time zone').fill('America/New_York');
  await row.getByRole('button', { name: 'Save changes', exact: true }).click();
  await row.getByText('Review the updated quarterly report.', { exact: true }).waitFor();
  const current = await page.evaluate(async () => (await window.ada.schedules()).items[0]);
  assert.equal(current.text, 'Review the updated quarterly report.'); assert.equal(current.timeZone, 'America/New_York');
  assert.equal(current.nextDueAt, '2099-10-01T15:15:00.000Z'); assert.equal(current.recurrence.frequency, 'monthly');
  await page.screenshot({ path: join(artifacts, 'scheduled-work.png') });
  await reminder.getByRole('button', { name: 'Dismiss reminder' }).click(); await reminder.waitFor({ state: 'detached' });
  await row.getByRole('button', { name: 'Cancel schedule' }).click(); await row.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Show history' }).click();
  await page.getByText('Cancelled', { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.ada.schedules(undefined, true))).items.length, 2);
  // Exercise the real paged UI without producing dozens of Windows test popups.
  await desktop.evaluate(({ Notification }) => { Notification.isSupported = () => false; });
  const writer = new Persistence(join(data, 'ada.sqlite')); await writer.ready;
  try {
    for (let i = 0; i < 52; i++) await writer.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', {
      kind: 'reminder', text: `Unread page fixture ${i}`, localTime: '2020-09-30T10:00:00', timeZone: 'Europe/Lisbon',
    });
  } finally { await writer.close(); }
  await page.waitForFunction(() => document.querySelectorAll('.scheduled-reminder').length === 50);
  await page.locator('.scheduled-work > .scroll-loader').first().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('.scheduled-reminder').length === 52);
  await page.waitForTimeout(2300);
  assert.equal(await page.locator('.scheduled-reminder').count(), 52, 'Polling preserves the loaded reminder pages');
  assert.equal(await page.getByRole('button', { name: 'More reminders', exact: true }).count(), 0);
  await desktop.evaluate(({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); view.setSize(520, 500); });
  const captureState = await page.evaluate(async () => {
    const before = { width: innerWidth, height: innerHeight, status: document.fonts.status, faces: [...document.fonts].map(font => ({ family: font.family, status: font.status })) };
    const fontsReady = await Promise.race([document.fonts.ready.then(() => true), new Promise(done => setTimeout(() => done(false), 500))]);
    return { before, fontsReady, width: innerWidth, height: innerHeight, status: document.fonts.status, readyState: document.readyState, visibility: document.visibilityState };
  });
  const nativeCaptureState = await desktop.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const state = { bounds: view.getBounds(), contentBounds: view.getContentBounds(), visible: view.isVisible(), focused: view.isFocused(), backgroundThrottling: view.webContents.getBackgroundThrottling(), invalidateAvailable: typeof view.webContents.invalidate === 'function' };
    // Navigation can restore background throttling. Repaint this isolated fixture before native capture.
    view.setFocusable(false); view.webContents.setBackgroundThrottling(false); view.showInactive(); view.webContents.invalidate(); return state;
  });
  const settledCapture = await page.evaluate(() => new Promise((resolvePaint, rejectPaint) => {
    let previous = '', stable = 0, frames = 0;
    const timer = setTimeout(() => rejectPaint(new Error('The isolated capture did not receive stable renderer frames.')), 5000);
    const frame = () => {
      const size = `${innerWidth}/${innerHeight}`; frames++; stable = size === previous ? stable + 1 : 0; previous = size;
      if (stable >= 3) { clearTimeout(timer); resolvePaint({ width: innerWidth, height: innerHeight, frames }); } else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
  await writeFile(join(artifacts, 'compact-capture-diagnostic.json'), JSON.stringify({ renderer: captureState, nativeBeforePaint: nativeCaptureState, settledCapture }, null, 2));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: join(artifacts, 'scheduled-work-compact.png'), timeout: 7000 });
  console.log('Native scheduling controls, real HTTP writes, reminder dismissal, recurrence editing and compact layout passed.');
} catch (error) {
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  if (page) { await page.screenshot({ path: join(artifacts, 'scheduled-work-failure.png'), timeout: 3000 }).catch(() => {}); console.log(JSON.stringify(await page.locator('.scheduled-work').evaluate(element => ({ rows: element.querySelectorAll('.schedule-row').length, reminders: element.querySelectorAll('.scheduled-reminder').length, width: element.clientWidth, scrollWidth: element.scrollWidth })).catch(() => ({ missingScheduleSection: true })))); }
  throw error;
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000); await exited; clearTimeout(fallback);
  try { const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir())); assert.ok(basename(data).startsWith('Ada schedules UI '));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
