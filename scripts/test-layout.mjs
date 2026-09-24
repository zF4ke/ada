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
let modelsAvailable = false, accountingPolls = 0;
const noteId = randomUUID(), replyId = randomUUID();
const source = 'Summarize the report and keep the original notes.';
const conversation = { version: 1, sequence: 2,
  messages: [{ kind: 'input.accepted', commandId: noteId, sequence: 1, handling: 'pending', receivedAt: new Date().toISOString(), content: 'I prefer a compact reading view.' },
    { kind: 'input.accepted', commandId: replyId, sequence: 2, handling: 'pending', receivedAt: new Date().toISOString(), content: source }],
  handling: [{ commandId: noteId, revision: 2, status: 'handled', taskIds: [], consequences: [] },
    { commandId: replyId, revision: 2, status: 'handled', taskIds: [], consequences: [{ kind: 'reply', text: 'The report compares two approaches. The first is easier to maintain; the second is faster when the collection grows. Your original notes are retained.', span: { start: 0, end: source.length, quote: source } }] }] };
const model = 'qwen/qwen3.8-27b:free';
const modelState = { configured: true, liveVerified: [], embeddingMetadata: null,
  configuration: { version: 1, selected: model, routes: [{ model, providers: ['fixture'], charging: 'free' }], embedding: null },
  catalog: [{ id: model, name: 'Qwen 3.8 27B', observedAt: new Date().toISOString(), modalities: ['text'], endpoints: [],
    intelligence: { value: 33.7, benchmark: 'Fixture index', version: null, reasoning: null, modelRevision: 'fixture-revision', source: 'fixture', observedAt: new Date().toISOString() } }] };
const modelAttempt = { id: 'accounting-fixture', model, startedAt: new Date().toISOString(), text: 'Fixture reply', status: 'complete',
  accountingPending: true, usage: { inputTokens: 10, outputTokens: 2, cost: null, accounting: 'unknown' } };
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401); response.end(); return; }
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/v1/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); return; }
  response.setHeader('Content-Type', 'application/json');
  if (path === '/v1/health') response.end(JSON.stringify({ version: 1, instanceId }));
  else if (path === '/v1/conversation') response.end(JSON.stringify(conversation));
  else if (path === '/v1/knowledge/input') {
    const sourceId = randomUUID(), sourceRevision = randomUUID(), participantId = randomUUID(), participantRevision = randomUUID();
    const record = content => ({ recordId: randomUUID(), revisionId: randomUUID(), number: 1, kind: content.kind, content, origin: 'inference', links: [
      { role: 'derived_from', recordId: sourceId, revisionId: sourceRevision, span: { start: 0, end: source.length, quote: source } },
      ...(content.kind === 'relationship' ? [{ role: 'participant', recordId: sourceId, revisionId: sourceRevision }, { role: 'participant', recordId: participantId, revisionId: participantRevision }] : []),
    ] });
    response.end(JSON.stringify({ source: { ...record({ kind: 'source', text: source }), recordId: sourceId, revisionId: sourceRevision, origin: 'owner', recordedAt: new Date().toISOString() }, handling: 'handled',
      interpretations: [record({ kind: 'relationship', relation: 'Qualifies', description: 'Keep compact tables readable in longer reports.', state: 'proposed', scope: { mode: 'contextual', basis: 'inferred', description: 'Report layouts.' } }),
        record({ kind: 'experience', summary: 'The report retained all original quotations.', attempts: ['fixture'], attribution: 'unassessed' }),
        record({ kind: 'asset', name: 'Report reference.pdf', purpose: 'A reviewed layout example.', mediaType: 'application/pdf', bytes: 2048 }),
        record({ kind: 'group', name: 'Report design', purpose: 'Related report preferences and examples.', abilityEvidence: 'unassessed' })],
      references: [{ recordId: sourceId, revisionId: sourceRevision, label: source, kind: 'source' }, { recordId: participantId, revisionId: participantRevision, label: 'Compact report tables', kind: 'statement' }],
    }));
  }
  else if (modelsAvailable && (path === '/v1/models' || path === '/v1/models/refresh')) response.end(JSON.stringify(modelState));
  else if (modelsAvailable && path === '/v1/models/invoke') response.end(JSON.stringify({ ...modelAttempt, status: 'running' }));
  else if (modelsAvailable && path === '/v1/models/attempt') {
    accountingPolls++;
    response.end(JSON.stringify(accountingPolls < 3 ? modelAttempt : { ...modelAttempt, accountingPending: false,
      usage: { inputTokens: 10, outputTokens: 2, cost: .002, accounting: 'observed' } }));
  }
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
  assert.ok(geometry.viewport >= 790, 'Automatic measurement must not undo the manual resize');
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/layout-resize.png' });
  assert.ok(Math.abs(geometry.errorInset) <= 1, 'Error aligns with adjacent settings content');
  assert.ok(Math.abs(geometry.unusedHeight) <= 1, 'Settings content fills a manually enlarged window');
  modelsAvailable = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('button', { name: 'Test selected model', exact: true }).waitFor();
  assert.ok((await page.getByRole('radio', { name: /Qwen 3.8 27B/ }).textContent()).includes('Not rated'), 'Unversioned scores are not presented as comparable');
  await page.getByRole('button', { name: 'Test selected model', exact: true }).click();
  await page.getByText('complete / $0.002000', { exact: true }).waitFor({ timeout: 5000 });
  assert.ok(accountingPolls >= 3, 'Terminal text does not stop polling while accounting is pending');
  await page.getByRole('button', { name: /Qwen 3.8 27B/ }).click();
  await page.locator('.ada-response').waitFor();
  assert.equal(await page.locator('.ada-response').count(), 1, 'Quiet capture does not manufacture an assistant reply');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(560, 480));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/conversation-handling.png' });
  await page.getByRole('button', { name: 'Inspect saved source' }).first().click();
  await page.getByRole('heading', { name: 'Qualifies' }).waitFor();
  await page.getByText('Participants', { exact: true }).click();
  await page.getByText('Compact report tables', { exact: true }).waitFor();
  await page.getByText('The report retained all original quotations.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Report reference.pdf' }).count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'Report design' }).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/knowledge-types.png' });
  await page.keyboard.press('Escape');
  await page.getByRole('region', { name: 'Source details' }).waitFor({ state: 'hidden' });
  console.log('Model error alignment and manual resize passed.');
} catch (error) {
  if (desktop) await (await desktop.firstWindow()).screenshot({ path: 'tmp/desktop/layout-failure.png' }).catch(() => {});
  throw error;
} finally {
  if (desktop) await desktop.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada layout '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
