import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { requireDesktopEntry } from './desktop-preflight.mjs';
if (!process.env.ADA_TEST_PACKAGE) await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'Ada conversation native '));
const packaged = process.env.ADA_TEST_PACKAGE;
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: packaged ? resolve(packaged, 'resources/server/node.exe') : process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
try {
  const retained = Number(process.env.ADA_TEST_HISTORY_SIZE ?? 10000);
  await promisify(execFile)(process.execPath, ['dist/tests/seed-conversation-ui.cjs', data, String(retained)], { windowsHide: true, timeout: 120000 });
  console.log(`Seeded ${retained} quiet notes.`);
  desktop = await electron.launch({ executablePath: packaged ? resolve(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'), args: packaged ? [] : [resolve('dist/desktop/main.cjs')], env });
  await desktop.firstWindow();
  let page;
  for (let index = 0; !page; index++) { assert.ok(index < 300); page = desktop.windows().find(view => view.url() === 'ada://app/index.html'); if (!page) await new Promise(done => setTimeout(done, 50)); }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.waitForFunction(() => document.querySelectorAll('[data-command-id]').length === 100);
  console.log('Opened real desktop with 100 rows.');
  const field = page.getByLabel('Message', { exact: true }); await field.fill('Keep this unfinished draft.');
  const rows = page.locator('[data-command-id]');
  const geometry = [];
  for (const expected of [200, 300, 300]) {
    await page.locator('.conversation').evaluate(view => { view.scrollTop = 0; });
    const earlier = page.getByRole('button', { name: 'Earlier messages', exact: true });
    await earlier.scrollIntoViewIfNeeded(); await earlier.focus();
    const anchor = await rows.first().evaluate(element => ({ id: element.dataset.commandId, top: element.getBoundingClientRect().top - element.closest('.conversation').getBoundingClientRect().top }));
    const priorIds = await rows.evaluateAll(elements => elements.map(element => element.dataset.commandId));
    await earlier.click();
    await page.waitForFunction(ids => !document.querySelector('[data-command-id]') || document.querySelector('[data-command-id]').dataset.commandId !== ids[0], priorIds);
    await page.getByRole('button', { name: 'Earlier messages', exact: true }).waitFor();
    assert.equal(await rows.count(), expected); assert.equal(await field.inputValue(), 'Keep this unfinished draft.');
    await page.waitForTimeout(150);
    const offset = await page.locator(`[data-command-id="${anchor.id}"]`).evaluate(element => element.getBoundingClientRect().top - element.closest('.conversation').getBoundingClientRect().top);
    console.log(JSON.stringify({ expected, before: anchor.top, after: offset, scrollTop: await page.locator('.conversation').evaluate(view => view.scrollTop), height: await page.locator('.conversation').evaluate(view => view.clientHeight) }));
    assert.ok(Math.abs(offset - anchor.top) < 2, `History anchor moved by ${offset - anchor.top}px`); geometry.push(offset - anchor.top);
  }
  const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8'));
  const input = await fetch(`http://127.0.0.1:${connection.port}/v1/input`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, conversationId: 'main', commandId: crypto.randomUUID(), content: 'A new receipt while viewing history.' }) });
  assert.equal(input.ok, true); await page.waitForTimeout(300);
  assert.equal(await rows.count(), 300); assert.equal(await page.getByText('A new receipt while viewing history.', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Latest messages', exact: true }).click();
  await page.getByText('A new receipt while viewing history.', { exact: true }).waitFor();
  assert.equal(await rows.count(), 100); assert.equal(await field.inputValue(), 'Keep this unfinished draft.');
  await mkdir('artifacts/conversation', { recursive: true }); await page.screenshot({ path: 'artifacts/conversation/10000-history.png' });
  console.log(JSON.stringify({ retained, initialRows: 100, maximumRows: 300, anchorOffsets: geometry, liveReceipt: true, draftPreserved: true }));
} catch (error) { console.error(error); throw error; }
finally {
  if (desktop) {
    const child = desktop.process(), exited = new Promise(done => { if (child.exitCode !== null) done(); else child.once('exit', done); });
    await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
    const fallback = setTimeout(() => child.kill(), 5000); await exited; clearTimeout(fallback);
  }
  try { const c = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${c.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir())); assert.ok(basename(data).startsWith('Ada conversation native '));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
