import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

// This fixture uses synthetic receipts and an authenticated fake server. It never calls a model.
await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada recall evidence ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), now = new Date().toISOString();
const commandId = fixture.snapshot.messages[0].commandId, task = fixture.snapshot.tasks[0];
const recordId = randomUUID(), revisionId = randomUUID(), receiptId = randomUUID(), taskReceiptId = randomUUID();
const sourceText = 'Keep the previous installer until the replacement starts cleanly. This is the exact original instruction.';
task.continuation.result = { summary: 'The release checklist follows your earlier instruction to preserve the previous installer until startup has passed.', files: [] };
const receipt = {
  id: receiptId, scope: { commandId }, createdAt: now, checkedAt: now, memorySequence: 4, mode: 'expanded', freshness: 'current', deliveryTracked: true,
  facets: [{ id: 'release', query: 'Which installer should remain available during an update?', at: '2026-10-24T00:00:00Z', status: 'supported', evidence: [{ recordId, revisionId }] },
    { id: 'older', query: 'Were earlier portable builds subject to a different rule?', status: 'unresolved', evidence: [], reason: 'Older conversations were outside this bounded search.' }],
  evidence: [{ recordId, revisionId, kind: 'source', reasons: ['lexical', 'semantic'], requiredBy: [], passages: [{ start: 0, end: sourceText.length, totalLength: sourceText.length, offsetUnit: 'utf16' }],
    occurredAt: '2026-01-09T18:00:00Z', capturedAt: '2026-01-10T10:00:00Z', revisedAt: '2026-01-10T10:00:00Z', validFrom: '2026-01-10T00:00:00Z', state: 'used', freshness: 'current', delivered: true, deliveredPassages: [{ start: 0, end: sourceText.length }] },
    { recordId: randomUUID(), revisionId: randomUUID(), kind: 'statement', reasons: ['related'], requiredBy: [], passages: [], capturedAt: now, revisedAt: now, state: 'retrieved', freshness: 'current', delivered: false }],
  budget: { maximumQueries: 4, maximumRounds: 2, maximumCandidates: 12, maximumHydratedBytes: 12000, maximumInputTokens: 3000, maximumElapsedMs: 30000 },
  spent: { queries: 2, rounds: 1, candidates: 4, hydratedBytes: 900, preparedBytes: 700, estimatedInputTokens: 175, elapsedMs: 48, embeddingRequests: 1 },
  coverage: { eligible: 28, embedded: 20, generation: 'fixture', lexicalSequence: 4, retrieved: 2, inspected: 1, used: 1, exhaustive: false },
  gaps: [{ kind: 'scope', message: 'Older portable-build conversations were not inspected.' }], stopReason: 'evidence-found',
};
const source = { recordId, revisionId, number: 1, baseRevisionId: null, changeSequence: 1, kind: 'source', origin: 'owner', status: 'current', current: true, needsReview: false,
  recordedAt: '2026-01-10T10:00:00Z', validFrom: null, validUntil: null, links: [], content: { kind: 'source', origin: 'owner', text: sourceText, occurredAt: '2026-01-09T18:00:00Z' } };
let mode = 'ready', delayed;
const scopes = [], sourceReads = [], inspections = [];
const answer = (res, value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/v1/health') answer(res, { version: 1, instanceId });
  else if (url.pathname === '/v1/knowledge/recall') {
    const id = url.searchParams.get('id');
    if (!id) {
      scopes.push(Object.fromEntries(url.searchParams));
      if (mode === 'old-server') return answer(res, { message: 'Unsupported route.' }, 404);
      const taskScoped = url.searchParams.get('taskId') === task.id;
      const commandScoped = url.searchParams.get('commandId') === commandId;
      return answer(res, { items: taskScoped ? [{ ...receipt, id: taskReceiptId, scope: { taskId: task.id } }] : commandScoped ? [receipt] : [], nextCursor: null });
    }
    inspections.push(id);
    if (mode === 'loading') { delayed = () => answer(res, receipt); return; }
    if (mode === 'error') return answer(res, { message: 'Synthetic failure.' }, 503);
    if (mode === 'empty') return answer(res, { message: 'Receipt erased.' }, 404);
    answer(res, { ...receipt, id, ...(mode === 'stale' ? { freshness: 'changed', stopReason: 'stale', evidence: receipt.evidence.map(item => ({ ...item, freshness: 'changed' })),
      gaps: [{ kind: 'changed', message: 'A later instruction qualifies this source.' }] } : {}) });
  } else if (url.pathname === '/v1/knowledge/record') {
    sourceReads.push(Object.fromEntries(url.searchParams));
    if (url.searchParams.get('id') !== recordId || url.searchParams.get('revision') !== revisionId) return answer(res, {}, 404);
    answer(res, source);
  } else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep this draft', outbox: [], shortcut: 'Control+Alt+Shift+F9',
  alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const until = async check => { const end = Date.now() + 15000; while (!await check()) { assert.ok(Date.now() < end, 'Expected recall fixture state.'); await new Promise(done => setTimeout(done, 30)); } };
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const page = await mainDesktopPage(desktop); await backgroundDesktop(desktop);
  const capture = path => page.screenshot({ path, animations: 'disabled' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const ordinary = page.locator(`.ada-response[data-source-command-id="${commandId}"]:not(.task-finish-response)`);
  const finalAnswer = page.locator(`.task-finish-response[data-task-id="${task.id}"]`);
  await ordinary.getByRole('button', { name: 'Memory used', exact: true }).waitFor();
  await finalAnswer.getByRole('button', { name: 'Memory used', exact: true }).waitFor();
  assert.ok(scopes.some(scope => scope.commandId === commandId && !scope.taskId));
  assert.ok(scopes.some(scope => scope.taskId === task.id && !scope.commandId));
  await mkdir('artifacts/recall-evidence', { recursive: true });
  const typography = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 620); view.emit('resized'); }, width);
    await ordinary.hover();
    const control = ordinary.getByRole('button', { name: 'Memory used', exact: true });
    const actionStyle = await control.evaluate(element => { const button = getComputedStyle(element), strip = getComputedStyle(element.parentElement); return { button: button.backgroundColor, strip: strip.backgroundColor }; });
    assert.deepEqual(actionStyle, { button: 'rgba(0, 0, 0, 0)', strip: 'rgba(0, 0, 0, 0)' });
    await control.click();
    const dialog = page.getByRole('dialog', { name: 'Memory used', exact: true });
    await dialog.getByRole('heading', { name: 'Evidence checked', exact: true }).waitFor();
    await dialog.getByText('Selected for answer', { exact: true }).waitFor();
    await dialog.getByText('Returned', { exact: true }).last().waitFor();
    const metrics = await dialog.evaluate(element => {
      const reader = element.querySelector('.recall-reader'), p = reader.querySelector('section p'), body = getComputedStyle(p), adjacent = getComputedStyle(document.querySelector('.ada-response .markdown-body p') ?? document.querySelector('.ada-response p'));
      const rect = element.getBoundingClientRect();
      return { width: innerWidth, bounds: { left: rect.left, right: rect.right }, overflow: reader.scrollWidth > reader.clientWidth, scrollbar: getComputedStyle(reader).scrollbarWidth, typography: { family: body.fontFamily, size: body.fontSize, weight: body.fontWeight, lineHeight: body.lineHeight }, adjacent: { family: adjacent.fontFamily, size: adjacent.fontSize, weight: adjacent.fontWeight, lineHeight: adjacent.lineHeight } };
    });
    assert.equal(metrics.width, width); assert.equal(metrics.overflow, false); assert.ok(metrics.bounds.left >= 19 && metrics.bounds.right <= width - 19);
    assert.equal(metrics.scrollbar, 'thin');
    assert.deepEqual(metrics.typography, metrics.adjacent); typography.push(metrics.typography);
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').withTags(['wcag2a', 'wcag2aa']).analyze();
    assert.deepEqual(audit.violations.map(value => value.id), []);
    await capture(`artifacts/recall-evidence/receipt-${width}.png`);
    await dialog.getByRole('heading', { name: 'Why search stopped', exact: true }).scrollIntoViewIfNeeded();
    await dialog.getByText('Requested evidence found', { exact: true }).waitFor();
    await dialog.getByText('Prepared evidence', { exact: true }).waitFor();
    await capture(`artifacts/recall-evidence/limits-${width}.png`);
    await dialog.getByRole('button', { name: 'Inspect source 1', exact: true }).click();
    await dialog.getByText(source.content.text, { exact: true }).waitFor();
    await until(() => dialog.locator('.memory-inspection-body').evaluate(element => Number(getComputedStyle(element).opacity) === 1));
    assert.equal(await dialog.locator('.revision-text').evaluate(element => getComputedStyle(element).color), 'rgb(229, 229, 229)', 'Original source uses the shared readable body color.');
    assert.deepEqual(sourceReads.at(-1), { id: recordId, revision: revisionId });
    if (width === 460) {
      await page.evaluate(() => { window.__recallSourceNode = document.querySelector('.recall-original .revision-text'); });
      const priorInspections = inspections.length;
      for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++fixture.snapshot.sequence, task: fixture.snapshot.tasks[1] })}\n\n`);
      await until(() => inspections.length > priorInspections);
      assert.equal(await page.evaluate(() => window.__recallSourceNode === document.querySelector('.recall-original .revision-text')), true, 'Unrelated work must not replace the source being read.');
    }
    await capture(`artifacts/recall-evidence/source-${width}.png`);
    await dialog.getByRole('button', { name: 'Back to evidence', exact: true }).click();
    assert.equal(await dialog.getByRole('button', { name: 'Inspect source 1', exact: true }).evaluate(element => element === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await control.evaluate(element => element === document.activeElement), true);
  }
  for (const state of ['loading', 'empty', 'error', 'stale']) {
    mode = state; await ordinary.hover(); await ordinary.getByRole('button', { name: 'Memory used', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Memory used', exact: true });
    if (state === 'error') await dialog.getByRole('alert').filter({ hasText: 'Could not load this memory evidence.' }).waitFor();
    else await dialog.getByText(state === 'loading' ? 'Loading memory evidence…' : state === 'empty' ? 'This evidence receipt is no longer available. Its source may have been erased.' : 'Memory changed after this answer. Inspect the current source before relying on it.', { exact: true }).waitFor();
    if (state !== 'stale') assert.equal(await dialog.locator('.recall-counts').count(), 0, 'Unavailable evidence must not show invented zero counts.');
    assert.equal((await dialog.innerText()).includes('remote method'), false, 'Owner-facing errors must not expose Electron bridge details.');
    await capture(`artifacts/recall-evidence/${state}.png`);
    if (state === 'loading') { delayed(); delayed = undefined; await dialog.getByRole('heading', { name: 'Evidence checked', exact: true }).waitFor(); }
    if (state === 'error') { mode = 'ready'; await dialog.getByRole('button', { name: 'Retry', exact: true }).click(); await dialog.getByRole('heading', { name: 'Evidence checked', exact: true }).waitFor(); }
    await page.keyboard.press('Escape');
  }
  mode = 'ready'; await finalAnswer.hover(); await finalAnswer.getByRole('button', { name: 'Memory used', exact: true }).click();
  await page.getByRole('dialog', { name: 'Memory used', exact: true }).getByRole('heading', { name: 'Evidence checked', exact: true }).waitFor();
  assert.equal(inspections.at(-1), taskReceiptId);
  await page.evaluate(() => window.ada.navigate('tasks'));
  await until(() => page.getByRole('dialog', { name: 'Memory used', exact: true }).count().then(count => count === 0));
  assert.equal((await page.evaluate(() => window.ada.state())).local.draft, 'Keep this draft');
  await page.evaluate(() => window.ada.navigate('conversation'));
  mode = 'old-server'; await page.reload();
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await ordinary.locator('.response-author').waitFor();
  await until(() => page.getByRole('button', { name: 'Memory used', exact: true }).count().then(count => count === 0));
  assert.ok(await ordinary.innerText());
  mode = 'ready';
  const epoch = (await page.evaluate(() => window.ada.state())).connectionEpoch;
  for (const client of fixture.clients) client.end();
  await until(() => page.evaluate(async epoch => { const state = await window.ada.state(); return state.connection === 'connected' && state.connectionEpoch > epoch; }, epoch));
  await ordinary.getByRole('button', { name: 'Memory used', exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.ada.state())).local.draft, 'Keep this draft');
  assert.deepEqual(errors, []);
  const results = { ordinaryAndTaskScopes: true, exactRevision: true, transparentHeaders: true, states: ['loading', 'empty', 'error', 'stale', 'old-server', 'reconnected'], widths: [460, 760], typography, focusReturn: true, navigationCleanup: true, stableSourceDuringUpdates: true, sourceBodyColor: 'rgb(229, 229, 229)', accessibility: 'WCAG 2 A/AA through axe' };
  await writeFile('artifacts/recall-evidence/results.json', JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results));
} finally {
  delayed?.(); await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
