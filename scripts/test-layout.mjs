import { openModelView } from './model-view-navigation.mjs';
import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { verifyModelPicker } from './verify-model-picker.mjs';
import { verifyUiPolish } from './verify-ui-polish.mjs';
import { verifyConversationControls } from './verify-conversation-controls.mjs';
import { verifyModelReasoning } from './verify-model-reasoning.mjs';
import { verifyTaskThread } from './verify-task-thread.mjs';
import { verifyThreadImport } from './verify-thread-import.mjs';
import { createThreadImportFixture } from './thread-import-fixture.mjs';
import { verifyDismissMotion } from './verify-dismiss-motion.mjs';

// Use the actual renderer and native window against an unavailable-model server.
// This isolates the two reported layout failures from external provider availability.
const accessibility = [];
async function audit(page, name) {
  if (!process.argv.includes('--accessibility')) return;
  // Electron cannot create a blank CDP target. Cross-origin app frames need their own audit.
  const result = await new AxeBuilder({ page }).setLegacyMode().withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  accessibility.push({ name, violations: result.violations, incomplete: result.incomplete, passed: result.passes.map(rule => rule.id) });
  if (result.incomplete.some(rule => rule.id === 'aria-hidden-focus')) {
    for (const key of ['Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[role=listbox]'))), true, `${name}: popup focus must not enter its hidden background`);
    }
  }
  // Native acrylic is outside Chromium's contrast model. Check the actual opaque-fallback color separately.
  if (await page.locator('.workspace').count()) {
    const original = await page.locator('.workspace').evaluate(element => { const prior = element.style.background; element.style.background = 'var(--surface-opaque)'; return prior; });
    try {
      const opaque = await new AxeBuilder({ page }).setLegacyMode().withRules(['color-contrast']).analyze();
      accessibility.push({ name: `${name}-opaque-contrast`, violations: opaque.violations, incomplete: opaque.incomplete, passed: opaque.passes.map(rule => rule.id) });
    } finally { await page.locator('.workspace').evaluate((element, prior) => { element.style.background = prior; }, original); }
  }
  await writeFile('tmp/desktop/accessibility.json', JSON.stringify(accessibility, null, 2));
}
async function waitForStableViewport(page) {
  await page.evaluate(() => new Promise(resolve => {
    let last = '', stable = 0;
    const frame = () => { const size = `${innerWidth}:${innerHeight}`; stable = size === last ? stable + 1 : 0; last = size;
      if (stable >= 4) resolve(); else requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  }));
}
const directory = await mkdtemp(join(tmpdir(), 'Ada layout '));
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
let modelsAvailable = false, accountingPolls = 0, indexingRetries = 0;
let holdModelConfiguration = false, heldModelConfiguration;
let conversationProgressOverride = {};
let searchConfigured = false;
let checkpointEntries = [];
let runtimeRestorations = 0;
let engineRestorations = 0;
const runtimeReference = { id: randomUUID(), hash: 'a'.repeat(64) };
const runtimeRecovery = { selection: { version: 1, current: runtimeReference, previous: null, provisional: true, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }, build: { version: '0.5.8', commit: null }, changes: [] };
runtimeRecovery.engines = { selection: structuredClone(runtimeRecovery.selection), changes: [] };
let toolkitRequests = 0;
let browserOpenRequests = 0;
let taskThreadReads = 0, taskThreadEvidenceFailures = 0, taskThreadPendingSettled = false;
let forbiddenRequests = 0;
const toolkitHtml = await readFile('tests/fixtures/toolkit-view.html', 'utf8');
const toolkitApp = { application: 'reading-list', releaseId: randomUUID(), revision: 1, name: 'Reading list', purpose: 'Track books and where you left off.', version: '1', stateSchema: { type: 'object' },
  state: { books: [{ title: 'The Left Hand of Darkness', page: 37 }] }, actions: [{ name: 'update-page', input: { type: 'object', required: ['page'], properties: { page: { type: 'integer', minimum: 0 } }, additionalProperties: false } }] };
const assetHash = createHash('sha256').update('fixture').digest('hex');
const assetRecord = { recordId: randomUUID(), revisionId: randomUUID(), kind: 'asset', number: 1, origin: 'import', links: [], content: { kind: 'asset', name: 'notes.txt', purpose: 'A saved attachment.', mediaType: 'text/plain', bytes: 7, hash: assetHash } };
await mkdir(join(directory, 'assets', assetHash.slice(0, 2)), { recursive: true });
await writeFile(join(directory, 'assets', assetHash.slice(0, 2), assetHash), 'fixture');
const questionAnswers = [];
const eventClients = new Set();
const noteId = randomUUID(), replyId = randomUUID();
const source = 'Summarize the report and keep the original notes.';
const graphSourceId = randomUUID(), graphSourceRevision = randomUUID();
const graphNodes = [{ recordId: graphSourceId, revisionId: graphSourceRevision, kind: 'source', label: source, current: true, needsReview: false },
  ...['Compact report tables', 'Preserve original quotations', 'Reading view preferences', 'Evidence remains inspectable', 'A qualification for long documents', 'Keep dense tables readable', 'Later feedback'].map(label => ({ recordId: randomUUID(), revisionId: randomUUID(), kind: 'statement', label, current: true, needsReview: false }))];
const graphEdges = graphNodes.slice(1).map((node, i) => ({ id: i + 1, from: node.revisionId, to: graphSourceRevision, role: 'derived_from' }));
const polishDescription = `ReportContext${'UnbrokenEvidenceReference'.repeat(16)}`;
const polishRecord = { ...graphNodes[1], number: 1, origin: 'inference', links: [],
  content: { kind: 'statement', mode: 'inference', text: 'Compact report tables remain readable with preserved source evidence.', uncertainty: 'tentative',
    scope: { mode: 'contextual', basis: 'inferred', description: polishDescription, entities: ['reports'] } } };
if (process.argv.includes('--ui-polish')) graphNodes[1].label = `Compact report tables ${polishDescription}`;
const conversation = { version: 1, sequence: 2,
  messages: [{ kind: 'input.accepted', commandId: noteId, sequence: 1, handling: 'pending', receivedAt: new Date().toISOString(), content: 'I prefer a compact reading view.' },
    { kind: 'input.accepted', commandId: replyId, sequence: 2, handling: 'pending', receivedAt: new Date().toISOString(), content: source }],
  handling: [{ commandId: noteId, revision: 2, status: 'interpreting', taskIds: [], consequences: [] },
    { commandId: replyId, revision: 2, status: 'handled', taskIds: [], consequences: [{ kind: 'reply', text: 'The report compares two approaches. The first is easier to maintain; the second is faster when the collection grows. Your original notes are retained.', span: { start: 0, end: source.length, quote: source } }] }] };
if (process.argv.includes('--ui-polish')) {
  conversation.handling[0] = { ...conversation.handling[0], status: 'failed', error: 'The local model server returned HTTP 400. Check its loaded model and server settings.' };
}
if (process.argv.includes('--window-growth')) {
  conversation.handling[0].status = 'handled';
  conversation.handling[0].consequences = conversation.handling[1].consequences;
  conversation.handling[1].status = 'interpreting';
  conversation.handling[1].consequences = [];
}
const model = 'openrouter/free';
if (process.argv.includes('--dismiss-motion')) {
  conversation.messages = Array.from({ length: 40 }, (_, index) => ({ kind: 'input.accepted', commandId: randomUUID(), sequence: index + 1, handling: 'pending', receivedAt: new Date().toISOString(), content: `Dismissal fixture ${index}. ${'Readable conversation content. '.repeat(12)}` }));
  conversation.handling = conversation.messages.map(message => ({ commandId: message.commandId, revision: 1, status: 'handled', taskIds: [], consequences: [] }));
  conversation.sequence = 40;
}
const modelState = { configured: true, connections: { openrouter: true, zen: false }, liveVerified: [], embeddingMetadata: null,
  configuration: { version: 1, selected: model, routes: [{ model, providers: [], routing: 'free-models', charging: 'free' }], embedding: { model: 'openai/text-embedding-3-small', dimensions: 1536, generation: 'fixture-index', providers: ['openai'] } },
  catalog: [{ id: model, name: 'Free models', observedAt: new Date().toISOString(), modalities: ['text'], endpoints: [],
    router: { kind: 'free-models', price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: ['tools'] }, intelligence: null }] };
modelState.configuration.routes.push({ model: 'z-ai/glm-5.3-flash', providers: ['fixture'], charging: 'paid' });
const modelAttempt = { id: 'accounting-fixture', model, startedAt: new Date().toISOString(), text: 'Fixture reply', status: 'complete',
  accountingPending: true, usage: { inputTokens: 10, outputTokens: 2, cost: null, accounting: 'unknown' } };
const threadImportFixture = createThreadImportFixture();
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401); response.end(); return; }
  const path = new URL(request.url, 'http://localhost').pathname;
  if (process.argv.includes('--thread-import') && threadImportFixture.handle(request, response)) return;
  if (path === '/v1/events') { response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': ready\n\n'); eventClients.add(response); response.on('close', () => eventClients.delete(response)); return; }
  response.setHeader('Content-Type', 'application/json');
  if (path === '/v1/health') response.end(JSON.stringify({ version: 1, instanceId }));
  else if (path === '/v1/devices') response.end(JSON.stringify({ local: { id: instanceId, name: 'Fixture desktop', host: '127.0.0.1', port: server.address().port, role: 'client-server', version: 'fixture' },
    enabled: false, listening: false, tailscale: false, knowledge: { records: 8, revisions: 12, assets: 1, assetBytes: 7, sequence: conversation.sequence }, database: { mainBytes: 1073741824, walBytes: 268435456, sharedMemoryBytes: 32768, totalBytes: 1342210048 }, peers: [], discovered: [], conflicts: [] }));
  // Reminders are part of every conversation view, so the fixture always answers with an empty list.
  else if (['/v1/schedules', '/v1/schedules/reminders'].includes(path)) response.end(JSON.stringify({ items: [], nextCursor: null, reminders: [], nextReminderCursor: null }));
  else if (path === '/v1/conversation/context') response.end(JSON.stringify({ model: modelState.configuration.selected, contextTokens: 32000, outputReserve: 4096, inputBudget: 24000,
    request: { id: 'fixture-context', commandId: noteId, status: 'finished', inputTokens: 900, counting: 'reported', historySources: 1, followUpSources: 0, omitted: false } }));
  else if (path === '/v1/conversation/progress') response.end(JSON.stringify(conversation.handling.filter(item => item.status === 'interpreting').map(item => ({
    commandId: item.commandId, phase: 'retrieving', toolName: 'search_knowledge', attemptNumber: 2,
    startedAt: new Date(Date.now() - 20000).toISOString(), updatedAt: new Date().toISOString(), ...conversationProgressOverride }))));
  else if (path === '/v1/conversation') response.end(JSON.stringify(conversation));
  else if (path === '/v1/conversation/page') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const input = JSON.parse(body), messages = conversation.messages.filter(message => (!input.excluded?.includes(message.commandId)) && (!input.included || input.included.includes(message.commandId)));
      response.end(JSON.stringify({ ...conversation, messages, handling: conversation.handling.filter(handling => messages.some(message => message.commandId === handling.commandId)) }));
    });
  }
  else if (path === '/v1/input/stop') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const commandId = JSON.parse(body), handling = conversation.handling.find(item => item.commandId === commandId);
      Object.assign(handling, { stopped: true, status: 'handled', revision: handling.revision + 1 });
      for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling })}\n\n`);
      response.end(JSON.stringify({ requested: true }));
    });
  }
  else if (path === '/v1/tasks/command' && process.argv.includes('--questions')) {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const answer = JSON.parse(body); questionAnswers.push(answer);
      const task = conversation.tasks.find(task => task.id === answer.taskId);
      task.status = 'ready'; task.revision++; task.continuation = null;
      for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task })}\n\n`);
      response.end('{}');
    });
  }
  else if (path === '/v1/runtime') response.end(JSON.stringify(runtimeRecovery));
  else if (path === '/v1/runtime/restore') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const request = JSON.parse(body); assert.deepEqual(request.expected, runtimeReference);
      if (request.scope === 'engine') engineRestorations++; else runtimeRestorations++;
      const target = request.scope === 'engine' ? runtimeRecovery.engines : runtimeRecovery;
      target.selection.current = null; target.selection.previous = runtimeReference;
      target.changes.push({ id: request.id, mode: 'restore', status: 'adopted', createdAt: new Date().toISOString() }); response.end('{}'); });
  }
  else if (path === '/v1/toolkit') response.end(JSON.stringify([toolkitApp]));
  else if (path === '/v1/tasks/browser') { browserOpenRequests++; response.end('{"shown":true}'); }
  else if (path === '/v1/tasks/progress') response.end('[]');
  else if (path === '/v1/tasks/thread') {
    const query = new URL(request.url, 'http://localhost').searchParams;
    const before = Number(query.get('before'));
    if (query.has('watch')) { response.end(JSON.stringify({ olderCursor: null, items: query.get('watch').split(',').map(id => ({ cursor: Number(id.replace('operation-', '')), id, at: '2026-10-14T05:01:00Z', name: 'model', outcome: taskThreadPendingSettled ? 'succeeded' : 'pending', text: 'I found the delivery problem in the context fitter.', thinking: 'The current result is present. I can implement the correction.', proposals: ['read_task_history'], truncated: false })) })); return; }
    const latestStart = ++taskThreadReads > 1 ? 65 : 10;
    const start = before === 65 ? 35 : before === 35 ? 10 : latestStart;
    response.end(JSON.stringify({ olderCursor: before === 10 ? null : start, items: before === 10 ? [{ cursor: 1, id: 'earlier', at: '2026-10-14T05:00:00Z', name: 'model', outcome: 'succeeded', text: 'Started by inspecting the current source.', thinking: null, proposals: [], truncated: false }] :
      Array.from({ length: before === 65 ? 30 : 25 }, (_, n) => ({ cursor: n + start, id: `operation-${n + start}`, at: '2026-10-14T05:01:00Z', name: n % 2 ? 'run_shell' : 'model', preview: n % 2 ? 'rg source' : null, outcome: taskThreadReads === 1 && n === 0 ? 'pending' : 'succeeded', text: n % 2 ? null : 'I found the delivery problem in the context fitter.', thinking: n % 2 ? null : 'The current result is present. I can implement the correction.', proposals: n % 2 ? [] : ['read_task_history'], truncated: false })) }));
  }
  else if (path === '/v1/tasks/thread-evidence') {
    const query = new URL(request.url, 'http://localhost').searchParams, more = query.has('field');
    if (Number(query.get('attempt')?.replace('operation-', '')) % 2 === 0) { response.end(JSON.stringify({ fields: [{ cursor: 2, path: '$.toolCalls[0].name', text: 'read_task_history', nextOffset: null }, { cursor: 4, path: '$.toolCalls[0].arguments.offset', text: '8000', nextOffset: null }], nextCursor: null })); return; }
    if (process.argv.includes('--task-thread') && taskThreadEvidenceFailures++ === 0) { response.writeHead(503); response.end('{"message":"Fixture temporary failure"}'); return; }
    response.end(JSON.stringify({ fields: more ? [{ cursor: 4, path: '$.result.stdout', text: 'remaining command output', nextOffset: null }] : [{ cursor: 2, path: '$.arguments.command', text: 'rg source', nextOffset: null }, { cursor: 4, path: '$.result.stdout', text: '', nextOffset: 8000 }], nextCursor: null }));
  }
  else if (path === '/v1/tasks/artifact') response.end(JSON.stringify({ taskId: 'fixture', path: 'report.txt', hash: 'a'.repeat(64), bytes: 43, mediaType: 'text/plain', base64: Buffer.from('Original report.\n<script>Not executed</script>').toString('base64') }));
  else if (path === '/v1/tasks/context') response.end(JSON.stringify({ id: randomUUID(), taskId: 'fixture', taskRevision: 1, reviewedSequence: 1, ready: true,
    records: [{ ...graphNodes[0], content: { kind: 'source', text: source } }], evidence: [],
    decision: { selections: [{ recordId: graphSourceId, revisionId: graphSourceRevision, purpose: 'Preserve the original report instructions.' }], exclusions: [], gaps: ['The final comparison is not available yet.'], reviews: [], offerId: 'fixture' } }));
  else if (path === '/v1/knowledge/imports') response.end(JSON.stringify({ imports: [
    { id: 'import-fixture', taskId: 'fixture', path: 'notes.jsonl', namespace: 'notes', bytes: 1000, offset: 640, sources: 64, complete: false },
  ], nextCursor: null }));
  else if (path === '/v1/knowledge') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const records = graphNodes.filter(node => (!params.get('query') || node.label.toLowerCase().includes(params.get('query').toLowerCase())) && (!params.get('kind') || node.kind === params.get('kind')))
      .map(node => ({ ...node, content: { kind: node.kind, text: node.label, uncertainty: 'tentative' }, number: 1, origin: 'inference', links: [] }));
    response.end(JSON.stringify({ records, nextCursor: null }));
  }
  else if (path === '/v1/knowledge/record') {
    const requested = new URL(request.url, 'http://localhost').searchParams.get('id');
    response.end(JSON.stringify(process.argv.includes('--ui-polish') && requested === polishRecord.recordId ? polishRecord : assetRecord));
  }
  else if (path === '/v1/knowledge/history-page') {
    const params = new URL(request.url, 'http://localhost').searchParams, older = params.get('before') === '2';
    response.end(JSON.stringify({ revisions: [{ recordId: params.get('id'), revisionId: randomUUID(), number: older ? 1 : 2,
      kind: 'source', content: { kind: 'source', text: older ? 'Earlier wording, preserved as evidence.' : 'Compact report tables with readable labels.', author: 'Owner', occurredAt: '2026-09-20T12:00:00Z' },
      origin: 'owner', current: !older, recordedAt: '2026-09-25T12:00:00Z', links: [] }], nextCursor: older ? null : 2 }));
  }
  else if (path === '/v1/knowledge/processing') response.end(JSON.stringify({ revisionId: graphSourceRevision, input: null,
    reviews: [{ reason: 'intake', state: 'pending', error: null }], search: { lexical: true, generation: 'fixture', projected: true, segments: 4, indexed: 2, errors: ['The embedding response did not match the request.'] } }));
  else if (path === '/v1/toolkit/view') response.end(JSON.stringify({ html: toolkitHtml, releaseId: toolkitApp.releaseId }));
  else if (path === '/forbidden') { forbiddenRequests++; response.end('{}'); }
  else if (path === '/v1/toolkit/action') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const command = JSON.parse(body); toolkitRequests++;
      assert.equal(command.action.releaseId, toolkitApp.releaseId); assert.equal(command.action.expectedRevision, toolkitApp.revision);
      assert.deepEqual(command.action.input, { page: toolkitRequests === 1 ? 42 : 43 }); toolkitApp.state.books[0].page = command.action.input.page; toolkitApp.revision++;
      response.end('{}');
    });
  }
  else if (path === '/v1/knowledge/deletion/plan') response.end(JSON.stringify({ roots: [graphSourceId], fingerprint: 'fixture', records: 8, tasks: 2, replies: 3, assets: 1, applications: 1 }));
  else if (path === '/v1/knowledge/deletion/erase') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const command = JSON.parse(body); assert.deepEqual(command.roots, [graphSourceId]); assert.equal(command.fingerprint, 'fixture'); response.end(JSON.stringify({ id: command.id, complete: true, affectedCheckpoints: ['older-copy'] })); });
  }
  else if (path === '/v1/knowledge/input') {
    const sourceId = graphSourceId, sourceRevision = graphSourceRevision, participantId = randomUUID(), participantRevision = randomUUID();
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
  else if (path === '/v1/knowledge/neighborhood') {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const node = graphNodes.find(node => node.recordId === params.get('id'));
    if (!node) { response.writeHead(404); response.end('{}'); return; }
    const links = graphEdges.filter(edge => edge.id > Number(params.get('after') ?? 0) && (edge.from === node.revisionId || edge.to === node.revisionId));
    const page = links.slice(0, 6), revisions = new Set([node.revisionId, ...page.flatMap(edge => [edge.from, edge.to])]);
    response.end(JSON.stringify({ focus: { ...node, number: 1, content: { kind: node.kind, text: node.label }, links: [] }, nodes: graphNodes.filter(node => revisions.has(node.revisionId)), edges: page,
      nextCursor: links.length > 6 ? page.at(-1).id : null }));
  }
  else if (path === '/v1/checkpoints' && request.method === 'GET') response.end(JSON.stringify(checkpointEntries));
  else if (path === '/v1/checkpoints' && request.method === 'POST') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const { id } = JSON.parse(body); const checkpoint = { version: 1, id, createdAt: new Date().toISOString(), runtimeVersion: 'fixture', schema: 11, database: { bytes: 250000, hash: 'fixture' }, assets: [] };
      checkpointEntries = [{ id, checkpoint, pinned: false }, ...checkpointEntries]; response.end(JSON.stringify(checkpoint)); });
  }
  else if (path === '/v1/checkpoints/pin') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const { id, pinned } = JSON.parse(body); checkpointEntries = checkpointEntries.map(entry => entry.id === id ? { ...entry, pinned } : entry); response.end('{}'); });
  }
  else if (path === '/v1/checkpoints/remove') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const { id } = JSON.parse(body); checkpointEntries = checkpointEntries.filter(entry => entry.id !== id); response.end('{}'); });
  }
  else if (path === '/v1/checkpoints/restore-preview') response.end(JSON.stringify({ restored: 4, withdrawn: 2, protectedRecords: 3, newerInputs: 1, retainedTasks: 2 }));
  else if (path === '/v1/checkpoints/models-preview') response.end(JSON.stringify({ configuration: { version: 1, selected: 'xiaomi/mimo-v2.6-pro', routes: [{ model: 'xiaomi/mimo-v2.6-pro', providers: ['xiaomi'], charging: 'paid' }], embedding: null }, expected: 'a'.repeat(64) }));
  else if (path === '/v1/checkpoints/models-restore') response.end(JSON.stringify({}));
  else if (path === '/v1/checkpoints/restore') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const request = JSON.parse(body); response.end(JSON.stringify({ ...request, restored: 4, withdrawn: 2, protectedRecords: 3, newerInputs: 1, retainedTasks: 2 })); });
  }
  else if (path === '/v1/models/costs') response.end(JSON.stringify({ observedAt: new Date().toISOString(), since: '2026-09-25T00:00:00Z', dayStart: '2026-09-25T00:00:00Z',
    today: { usd: .00423, requests: 5, known: 3, unknown: 1, pending: 1 }, total: { usd: 1.26423, requests: 35, known: 33, unknown: 1, pending: 1 },
    models: [{ model: 'z-ai/glm-5.3-flash', kind: 'chat', total: { usd: 1.26, requests: 25, known: 23, unknown: 1, pending: 1 } },
      { model: 'openai/text-embedding-3-small', kind: 'embedding', total: { usd: .00423, requests: 8, known: 8, unknown: 0, pending: 0 } },
      { model, kind: 'chat', total: { usd: 0, requests: 2, known: 2, unknown: 0, pending: 0 } }] }));
  else if (path === '/v1/models') response.end(JSON.stringify(modelState));
  else if (path === '/v1/models/embedding/refresh') response.end(JSON.stringify(modelState.embeddingMetadata));
  else if (path === '/v1/models/search') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { if (body) searchConfigured = true; response.end(JSON.stringify({ configured: searchConfigured })); });
  }
  else if (modelsAvailable && path === '/v1/models/key') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const key = JSON.parse(body); if (key === 'fixture-rejected-key') { response.writeHead(500); response.end(JSON.stringify({ message: 'Could not save the provider key.' })); }
      else { modelState.connections.openrouter = true; response.end(JSON.stringify(modelState)); } });
  }
  else if (path === '/v1/models/local/discover') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const { baseUrl } = JSON.parse(body);
      const delayed = baseUrl.includes(':1236/');
      const details = delayed ? [{ id: 'delayed-alias', name: 'Delayed model', loaded: true, contextLength: 2048, images: true, tools: true }]
        : [{ id: 'loaded-alias', name: 'Vision model', loaded: true, contextLength: 16384, maximumContextLength: 262144, images: true, tools: true, quantization: 'Q4_K_M' },
          { id: 'canonical/vision-model-with-an-unusually-long-canonical-identifier-and-quantization', name: 'Vision model', loaded: true, contextLength: 16384, maximumContextLength: 262144, images: true, tools: true, quantization: 'Q4_K_M' },
          { id: 'unloaded-model', name: 'Unloaded model', loaded: false, maximumContextLength: 131072, images: false, tools: false }];
      const answer = () => response.end(JSON.stringify({ baseUrl: baseUrl.replace(/\/$/, ''), models: details.map(model => model.id), details }));
      if (delayed) setTimeout(answer, 250); else answer();
    });
  }
  else if (modelsAvailable && path === '/v1/models/refresh') response.end(JSON.stringify(modelState));
  else if (modelsAvailable && path === '/v1/models/configuration') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { if (holdModelConfiguration) { holdModelConfiguration = false; heldModelConfiguration = response; return; } modelState.configuration = JSON.parse(body); response.end(JSON.stringify(modelState)); });
  }
  else if (modelsAvailable && path === '/v1/models/zen/key') {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => { const input = JSON.parse(body); assert.equal(input.key, 'fixture-zen-key'); assert.equal(input.policy, modelState.zenPolicy.revision);
      modelState.connections.zen = true; modelState.configuration.zenPolicy = input.policy; response.end(JSON.stringify(modelState)); });
  }
  else if (modelsAvailable && path === '/v1/models/invoke') response.end(JSON.stringify({ ...modelAttempt, status: 'running' }));
  else if (path === '/v1/knowledge/index') response.end(JSON.stringify({ generation: 'fixture-index', indexed: 4, segments: 10, running: indexingRetries > 0, sources: [], queryErrors: [],
    errors: indexingRetries ? [] : [{ attemptId: 'fixture', error: 'Indexing was interrupted.' }] }));
  else if (path === '/v1/knowledge/index/retry') { indexingRetries++; response.end(JSON.stringify({ requested: true })); }
  else if (modelsAvailable && path === '/v1/models/attempt') {
    accountingPolls++;
    response.end(JSON.stringify(accountingPolls < 3 ? modelAttempt : { ...modelAttempt, accountingPending: false,
      usage: { inputTokens: 10, outputTokens: 2, cost: .002, accounting: 'observed' } }));
  }
  else { response.writeHead(503); response.end(JSON.stringify({ message: 'Model settings are unavailable.' })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory, ...(process.env.ADA_DESKTOP_ENTRY ? { ADA_NODE_PATH: process.execPath } : {}) };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch(process.env.ADA_DESKTOP_ENTRY
    ? { executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve(process.env.ADA_DESKTOP_ENTRY)], env }
    : { executablePath: resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada', 'Ada.exe'), env });
  await desktop.firstWindow();
  const deadline = Date.now() + 10000;
  while (!desktop.windows().some(view => view.url() === 'ada://app/index.html')) {
    if (Date.now() > deadline) {
      await mkdir('tmp/desktop', { recursive: true });
      const windows = desktop.windows();
      console.error('Launch windows:', JSON.stringify(await Promise.all(windows.map(async view => ({ url: view.url(), title: await view.title() })))));
      for (const [index, view] of windows.entries()) await view.screenshot({ path: `tmp/desktop/layout-launch-failure-${index}.png` });
      throw new Error('Main window did not load');
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const page = desktop.windows().find(view => view.url() === 'ada://app/index.html');
  const rail = desktop.windows().find(view => view.url().endsWith('?navigation'));
  page.setDefaultTimeout(30000);
  page.on("pageerror", error => console.error("Renderer error", error));
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.locator('.model-trigger').waitFor();
  if (process.argv.includes('--database-size')) {
    await rail.getByRole('button', { name: 'Devices', exact: true }).click();
    await page.locator('.device-database-size').waitFor();
    await mkdir('artifacts/devices', { recursive: true });
    for (const width of [460, 760]) {
      await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 620), width);
      await waitForStableViewport(page);
      assert.equal(await page.locator('.device-database-size strong').textContent(), '1.3 GB');
      assert.equal(await page.locator('.device-database-size span').textContent(), 'Database');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: `artifacts/devices/database-${width}.png` });
    }
    console.log('Compact Devices shows database plus journals, separately from attachment bytes, at narrow and normal widths.');
  } else if (process.argv.includes('--dismiss-motion')) {
    await verifyDismissMotion({ desktop, page });
  } else if (process.argv.includes('--conversation-controls')) {
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(460, 620));
    await waitForStableViewport(page);
    await verifyConversationControls(page, { conversation, eventClients, directory: 'tmp/desktop', setProgress: progress => { conversationProgressOverride = progress; },
      resize: async width => { await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 620), width); await waitForStableViewport(page); } });
    await audit(page, 'conversation-controls');
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), [], 'Accessibility violations; see tmp/desktop/accessibility.json');
    console.log('Native conversation Stop, context, dismissed history and flat retry passed.');
  } else if (process.argv.includes('--model-reasoning')) {
    modelsAvailable = true;
    modelState.catalog.push({ id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', observedAt: new Date().toISOString(), modalities: ['text'],
      reasoning: { supportedEfforts: ['low', 'high', 'max'] }, intelligence: null,
      endpoints: [{ provider: 'fixture', name: 'Fixture', contextLength: 1048576, parameters: ['tools', 'reasoning', 'reasoning_effort'],
        price: { input: .0000001, output: .0000002, baseFree: false, other: {} } }] });
    await verifyModelReasoning({ page, modelState, audit,
      holdConfiguration: () => { holdModelConfiguration = true; }, configurationPending: () => Boolean(heldModelConfiguration),
      rejectConfiguration: () => { assert.ok(heldModelConfiguration); heldModelConfiguration.writeHead(503); heldModelConfiguration.end(JSON.stringify({ message: 'Fixture model add rejected.' })); heldModelConfiguration = undefined; },
    });
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), [], 'Accessibility violations; see tmp/desktop/accessibility.json');
  } else if (process.argv.includes('--model-picker')) {
    modelsAvailable = true;
    modelState.catalog.push({ id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', observedAt: new Date().toISOString(), modalities: ['text'], endpoints: [], intelligence: null,
      errorCode: 'route_unavailable', error: 'This model has no available OpenRouter providers. Choose another model or provider.' });
    modelState.zenPolicy = { revision: 'a'.repeat(64), text: 'Fixture terms: prompts and replies may be used for model training.', source: 'fixture', observedAt: new Date().toISOString() };
    await verifyModelPicker({ desktop, page, audit, waitForStableViewport });
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), [], 'Accessibility violations; see tmp/desktop/accessibility.json');
  } else if (process.argv.includes('--thread-import')) {
    modelsAvailable = true;
    await verifyThreadImport({ desktop, page, fixture: threadImportFixture, audit, waitForStableViewport });
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), []);
  } else if (process.argv.includes('--task-thread')) {
    await verifyTaskThread({ desktop, page, rail, conversation, eventClients, audit, waitForStableViewport, settlePending: () => { taskThreadPendingSettled = true; } });
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), []);
  } else if (process.argv.includes('--ui-polish')) {
    await verifyUiPolish({ desktop, page, rail, audit, waitForStableViewport });
    assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id}`)), [], 'Accessibility violations; see tmp/desktop/accessibility.json');
  } else if (process.argv.includes('--questions')) {
    await page.getByRole('button', { name: 'Keep Ada on top' }).click();
    await page.getByRole('button', { name: 'Dismiss all messages' }).click();
    await page.locator('.conversation-turn').first().waitFor({ state: 'detached' });
    for (const mode of ['text', 'single', 'multiple']) {
      const task = { id: randomUUID(), parentId: null, sourceCommandId: null, goal: 'Question fixture', model, intent: 'run', status: 'waiting', revision: 1,
        generation: null, waitReason: 'Answer needed', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), dependencies: [],
        continuation: { ownerQuestion: mode === 'text' ? 'What should Ada change?' : 'Which parts should Ada change?', ownerQuestionId: randomUUID(), ownerQuestionMode: mode,
          ownerQuestionOptions: mode === 'text' ? [] : [{ label: 'Chat', description: 'Message spacing and contrast.' }, { label: 'Memory', description: 'Browsing and saved assets.' }] } };
      const questionId = task.continuation.ownerQuestionId;
      conversation.tasks = [task];
      for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task })}\n\n`);
      const form = page.locator('.task-question'); await form.waitFor();
      assert.equal(await form.getByRole('button', { name: 'Send answer' }).isDisabled(), true);
      if (mode === 'text') await form.getByRole('textbox').fill('Keep the background near black.');
      else if (mode === 'single') {
        const choices = form.getByRole('radio'); assert.equal(await choices.count(), 2);
        assert.equal(await choices.first().isChecked(), false);
        await choices.first().focus(); await page.keyboard.press('ArrowDown');
        assert.equal(await choices.last().isChecked(), true);
      } else {
        await form.getByRole('switch').first().check(); await form.getByRole('switch').last().check();
        await form.getByRole('textbox').fill('Start with the chat.');
      }
      await mkdir('tmp/desktop', { recursive: true });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `tmp/desktop/question-${mode}.png` });
      await form.getByRole('button', { name: 'Send answer' }).click();
      await form.waitFor({ state: 'detached' });
      const answer = questionAnswers.at(-1);
      assert.equal(answer.questionId, questionId);
      assert.deepEqual(answer.answer.selections, mode === 'text' ? [] : mode === 'single' ? ['Memory'] : ['Chat', 'Memory']);
      assert.ok(answer.answer.text || answer.answer.selections.length);
    }
    assert.equal(questionAnswers.length, 3);
    console.log('Free text, radio keyboard control, multiple selections and direct task answers passed.');
  } else if (process.argv.includes('--ui-sizing')) {
    await page.getByRole('button', { name: 'Keep Ada on top' }).click();
    assert.match(await page.locator('.model-trigger').innerText(), /Loading models/);
    modelsAvailable = true;
    await page.waitForFunction(() => !document.querySelector('.model-trigger').disabled);
    await page.waitForTimeout(600);
    const before = await page.evaluate(() => innerHeight);
    await page.getByRole('button', { name: 'Dismiss all messages', exact: true }).click();
    assert.ok(await page.locator('.conversation-turn').count() > 0, 'Dismissed turns remain during their exit animation');
    await page.locator('.conversation-turn').first().waitFor({ state: 'detached' });
    await page.waitForFunction(height => innerHeight < height - 50, before);
    await page.waitForTimeout(600);
    const empty = await page.evaluate(() => innerHeight);
    assert.ok(empty < 200, `Empty conversation should shrink, got ${empty}`);
    await page.getByRole('button', { name: 'Share screen or window', exact: true }).click();
    await page.locator('.screen-source').first().waitFor();
    await page.waitForFunction(height => innerHeight > height + 100, empty);
    await desktop.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
      view.emit('will-resize'); view.setSize(680, 690); view.emit('resized');
    });
    await page.waitForTimeout(500);
    const geometry = await page.locator('.screen-share-panel').evaluate(element => ({ bottom: element.getBoundingClientRect().bottom, viewport: innerHeight }));
    assert.ok(Math.abs(geometry.bottom - geometry.viewport) < 3, JSON.stringify(geometry));
    await mkdir('tmp/desktop', { recursive: true });
    await page.screenshot({ path: 'tmp/desktop/screen-picker-resize.png' });
    await page.getByRole('button', { name: 'Close screen picker' }).click();
    await page.waitForFunction(() => innerHeight < 200);
    await desktop.evaluate(({ shell }) => { shell.showItemInFolder = path => { globalThis.revealedAsset = path; }; });
    await page.evaluate(async record => { await window.ada.revealKnowledgeAsset(record.recordId, record.revisionId); }, assetRecord);
    assert.equal(await desktop.evaluate(() => globalThis.revealedAsset), join(directory, 'assets', assetHash.slice(0, 2), assetHash));
    await rm(join(directory, 'assets', assetHash.slice(0, 2), assetHash));
    assert.equal(await page.evaluate(async record => { try { await window.ada.revealKnowledgeAsset(record.recordId, record.revisionId); return false; } catch { return true; } }, assetRecord), true);
    console.log('Model retry, dismissal, panel sizing and verified asset reveal passed.');
  } else if (process.argv.includes('--window-growth')) {
    await page.locator('.thinking-row').waitFor();
    await page.evaluate(() => {
      const messages = document.querySelector('.messages');
      const thinking = messages.querySelector('.thinking-row');
      for (let index = 0; index < 3; index++) {
        const row = messages.querySelector('.message').cloneNode(true);
        row.querySelector('p').textContent = `A short saved message ${index + 1}`;
        messages.insertBefore(row, thinking.closest('.conversation-turn'));
      }
    });
    await page.waitForTimeout(800);
    const growth = await page.evaluate(() => {
      const conversation = document.querySelector('.conversation');
      const messages = document.querySelector('.messages');
      return { viewport: innerHeight, content: messages.scrollHeight, visible: conversation.clientHeight,
        overflow: conversation.scrollHeight - conversation.clientHeight, thinking: Boolean(messages.querySelector('.thinking-row')) };
    });
    console.log(JSON.stringify(growth));
    assert.ok(growth.thinking && growth.overflow <= 1, 'Window grows to show a new thinking row without a scrollbar');
    await page.evaluate(() => {
      const messages = document.querySelector('.messages');
      const thinking = messages.querySelector('.thinking-row');
      for (let index = 0; index < 6; index++) {
        const row = messages.querySelector('.message').cloneNode(true);
        row.querySelector('p').textContent = `Another saved message ${index + 1}`;
        messages.insertBefore(row, thinking.closest('.conversation-turn'));
      }
    });
    await page.waitForTimeout(800);
    const capped = await page.evaluate(() => {
      const conversation = document.querySelector('.conversation');
      return { viewport: innerHeight, overflow: conversation.scrollHeight - conversation.clientHeight,
        distanceFromBottom: conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight };
    });
    console.log(JSON.stringify(capped));
    assert.ok(capped.overflow > 0 && capped.distanceFromBottom <= 1, 'Thinking stays visible when the window reaches its height limit');
    await mkdir('tmp/desktop', { recursive: true });
    await page.screenshot({ path: 'tmp/desktop/thinking-window-growth.png' });
    await page.evaluate(() => { document.querySelector('.conversation').scrollTop = 0; });
    await page.waitForFunction(() => document.querySelector('.conversation').scrollTop === 0);
    await page.evaluate(() => {
      const messages = document.querySelector('.messages');
      const row = messages.querySelector('.message').cloneNode(true);
      row.querySelector('p').textContent = 'A later saved message';
      messages.insertBefore(row, messages.querySelector('.thinking-row').closest('.conversation-turn'));
    });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.querySelector('.conversation').scrollTop), 0, 'Reading older messages does not jump to the bottom');
    await page.evaluate(() => { const view = document.querySelector('.conversation'); view.scrollTop = view.scrollHeight; });
    conversation.handling[1] = { ...conversation.handling[1], revision: 3, status: 'handled' };
    for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[1] })}\n\n`);
    await page.locator('.thinking-row').waitFor({ state: 'detached' });
    await desktop.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
      view.emit('will-resize'); view.setSize(680, 532); view.emit('resized');
    });
    conversation.handling[1] = { ...conversation.handling[1], revision: 4, status: 'interpreting' };
    for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[1] })}\n\n`);
    await page.locator('.thinking-row').waitFor();
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => innerHeight > 532), 'New thinking activity releases the previous manual window height');
    assert.ok(await page.evaluate(() => { const view = document.querySelector('.conversation'); return view.scrollHeight - view.scrollTop - view.clientHeight <= 1; }),
      'Thinking appearing on the latest message keeps the conversation at the bottom');
  } else {
  await page.getByRole('button', { name: 'Keep Ada on top' }).click();
  await page.waitForFunction(() => !document.querySelector('.model-trigger')?.disabled);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const opening = await page.evaluate(async () => {
    document.querySelector('.model-trigger').click();
    const frames = [], timestamps = [];
    for (let index = 0; index < 24; index++) {
      await new Promise(requestAnimationFrame);
      const panel = document.querySelector('.model-panel');
      if (panel) { frames.push(Number(getComputedStyle(panel).opacity)); timestamps.push(performance.now()); }
    }
    return { frames, longestGap: Math.max(0, ...timestamps.slice(1).map((time, index) => time - timestamps[index])) };
  });
  assert.ok(opening.frames.some(value => value > 0 && value < 1) || opening.frames.includes(0) && opening.frames.includes(1) && opening.longestGap >= 180,
    `Picker visibly animates into view, allowing a frame gap that spans the fade: ${JSON.stringify(opening)}`);
  await page.getByRole('button', { name: 'Refresh model information', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.waitForTimeout(350);
  await desktop.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    view.emit('will-resize'); view.setSize(680, 800); view.emit('resized');
  });
  await page.waitForTimeout(350);
  const geometry = await page.evaluate(() => {
    const panel = document.querySelector('.model-panel').getBoundingClientRect();
    const notice = document.querySelector('.model-panel .inline-notice').getBoundingClientRect();
    const connection = document.querySelector('.model-selected-actions').getBoundingClientRect();
    const conversation = document.querySelector('.conversation');
    return { errorInset: Math.round(notice.left - connection.left), unusedHeight: Math.round(innerHeight - panel.bottom), panelHeight: Math.round(panel.height), viewport: innerHeight,
      chatHidden: conversation.hidden && getComputedStyle(conversation).display === 'none' };
  });
  console.log(JSON.stringify(geometry));
  assert.ok(geometry.chatHidden, 'Model settings replace the conversation');
  assert.ok(geometry.viewport >= 790, 'Automatic measurement must not undo the manual resize');
  await mkdir('tmp/desktop', { recursive: true });
  await page.screenshot({ path: 'tmp/desktop/layout-resize.png' });
  assert.ok(Math.abs(geometry.errorInset) <= 1, 'Error aligns with adjacent settings section');
  assert.ok(Math.abs(geometry.unusedHeight) <= 1, 'Settings content fills a manually enlarged window');
  const noticeAlignment = await page.evaluate(() => [true, false].map(action => {
    const notice = document.createElement('div');
    notice.className = 'inline-notice inline-notice-warning';
    notice.style.cssText = 'position:fixed;top:-200px;width:320px';
    notice.innerHTML = `<span class="notice-symbol"><svg class="ui-icon" viewBox="0 0 24 24"></svg></span><div class="notice-body"><span>${action ? 'Connection failed. Check the model route and try again.' : 'Could not load checkpoints.'}</span>${action ? '<button>Retry</button>' : ''}</div>`;
    document.body.append(notice);
    const body = notice.querySelector('.notice-body');
    const symbol = notice.querySelector('.notice-symbol').getBoundingClientRect();
    const label = body.querySelector('span').getBoundingClientRect();
    notice.remove();
    return { symbolCenter: symbol.top + symbol.height / 2, labelCenter: label.top + label.height / 2 };
  }));
  for (const alignment of noticeAlignment) assert.ok(Math.abs(alignment.symbolCenter - alignment.labelCenter) <= 1, 'Warning icon aligns with text');
  modelsAvailable = true;
  modelState.catalog.push({ id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', observedAt: new Date().toISOString(), modalities: ['text'], endpoints: [], intelligence: { value: 33.7 } });
  console.log('Refresh available models');
  await page.getByLabel('Message', { exact: true }).focus();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  await page.locator('.model-trigger').click();
  await page.getByRole('button', { name: 'Test selected model', exact: true }).waitFor();
  assert.equal(await page.locator('.model-option[data-model="openrouter/free"] .model-score [aria-label="No published score"]').count(), 1, 'A dynamic router has no fixed model intelligence score');
  assert.equal(await page.locator('.model-option').first().locator('.model-price-input').innerText(), '$0', 'Known free prices remain explicit zeroes');
  // The picker opens on the selected model's group. Paid models sit behind their own tab.
  await page.locator('.model-groups button', { hasText: 'Paid' }).click();
  assert.equal(await page.locator('.model-option[data-model="z-ai/glm-5.3-flash"] .model-score').innerText(), '33.7', 'Reported scores remain visible when optional benchmark metadata is absent');
  assert.equal(await page.getByRole('button', { name: 'Refresh', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Close model settings', exact: true }).count(), 0);
  assert.equal(await page.locator('.model-option[data-model="z-ai/glm-5.3-flash"] .model-price').innerText(), '—', 'Missing prices are not presented as zero');
  // Search spans groups, so the free router and a paid model share one list for the highlight check.
  await page.getByRole('searchbox', { name: 'Search models' }).fill('f');
  await page.locator('.model-option[data-model="openrouter/free"]').waitFor();
  const selectionFrames = await page.evaluate(async () => {
    document.querySelector('.model-option[data-model="z-ai/glm-5.3-flash"]').click();
    const frames = [];
    for (let index = 0; index < 32; index++) {
      await new Promise(requestAnimationFrame);
      const selected = document.querySelector('.model-option[aria-checked=true] .model-selection');
      if (selected) frames.push(selected.getBoundingClientRect().top);
    }
    return frames;
  });
  assert.ok(new Set(selectionFrames.map(value => Math.round(value))).size > 3, 'Selection highlight travels between rows');
  await page.getByRole('radio', { name: /Free models/ }).click();
  await page.waitForFunction(() => document.querySelector('.model-option')?.getAttribute('aria-checked') === 'true');
  await page.getByRole('searchbox', { name: 'Search models' }).fill('');
  await page.getByRole('button', { name: 'Test selected model', exact: true }).click();
  await page.getByText('Free models complete $0.002000', { exact: true }).waitFor({ timeout: 15000 });
  assert.ok(accountingPolls >= 3, 'Terminal text does not stop polling while accounting is pending');
  await openModelView(page, 'settings');
  console.log('Open indexing settings');
  await page.getByRole('tab', { name: 'Memory', exact: true }).click();
  await page.getByText('Indexed 4 of 10 passages.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Dimensions', exact: true }).count(), 1, 'Memory settings are directly visible in their dedicated tab.');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tmp/desktop/memory-search.png' });
  const dimensions = page.getByRole('combobox', { name: 'Dimensions', exact: true });
  await dimensions.click();
  await page.getByRole('option', { name: '768', exact: true }).waitFor();
  await page.waitForTimeout(300);
  const menuGeometry = await page.getByRole('combobox', { name: 'Dimensions', exact: true, includeHidden: true }).evaluate(button => {
    const menu = document.querySelector('.select-menu').getBoundingClientRect();
    const arrow = button.querySelector('.ui-icon').getBoundingClientRect();
    return { inside: menu.left >= 0 && menu.right <= innerWidth && menu.top >= 0 && menu.bottom <= innerHeight, arrowInset: button.getBoundingClientRect().right - arrow.right };
  });
  assert.equal(menuGeometry.inside, true, 'Dropdown stays inside the window near the bottom edge');
  assert.ok(menuGeometry.arrowInset >= 12, 'Dropdown arrow keeps an inner right gutter');
  await page.screenshot({ path: 'tmp/desktop/settings-dropdown.png' });
  await audit(page, 'settings-dropdown');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.activeElement?.textContent === '768');
  await page.keyboard.press('Enter');
  assert.equal(await dimensions.innerText(), '768');
  assert.equal(await dimensions.evaluate(button => document.activeElement === button), true, 'Selection restores trigger focus');
  await dimensions.click();
  await page.keyboard.press('Escape');
  await page.getByRole('listbox').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).count(), 1, 'Escape closes the dropdown before its parent');
  await dimensions.click();
  await page.getByRole('option', { name: '1536', exact: true }).click();
  console.log('Retry indexing');
  await page.getByRole('button', { name: 'Retry failed requests' }).click();
  await page.getByText('Indexing 4 of 10 passages.', { exact: true }).waitFor();
  assert.equal(indexingRetries, 1);
  assert.equal(await page.getByRole('switch', { name: 'Find memories by meaning', exact: true }).evaluate(button => document.activeElement === button), true, 'Successful retry preserves focus when its error section disappears');

  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tmp/desktop/embedding-status.png', animations: 'disabled' });
  console.log('Indexing screenshot saved');
  await page.locator('textarea').focus();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.model-panel').count(), 1, 'Focusing the composer keeps Settings open, like other destinations');
  await page.keyboard.press('Escape');
  await page.locator('.model-panel').waitFor({ state: 'detached' });
  await page.locator('.ada-response').waitFor();
  assert.equal(await page.locator('.ada-response').count(), 1, 'Quiet capture does not manufacture an assistant reply');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(560, 480));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/conversation-handling.png' });
  await audit(page, 'conversation-handling');
  await page.getByText('Reading memory', { exact: true }).waitFor();
  const thinking = await page.locator('.thinking-row').evaluate(async row => {
    const frames = [];
    // Cover a complete sweep, including its resting phase, at any refresh rate.
    const until = performance.now() + 2900;
    while (performance.now() < until) { await new Promise(requestAnimationFrame); frames.push(getComputedStyle(row.querySelector('.thinking-mark .ui-icon')).opacity); }
    const prior = row.previousElementSibling, label = row.querySelector('.thinking-label').getBoundingClientRect(), mark = row.querySelector('.thinking-mark').getBoundingClientRect();
    const bounds = row.getBoundingClientRect(), status = row.querySelector('[role="status"]').getBoundingClientRect(), conversation = row.closest('.conversation').getBoundingClientRect();
    return { frames: new Set(frames).size, below: bounds.top >= prior.getBoundingClientRect().bottom - 1,
      height: bounds.height, stop: Boolean(row.querySelector('.reply-control')), fillsRemainder: Math.abs(bounds.bottom - conversation.bottom),
      alignment: Math.abs(label.y + label.height / 2 - mark.y - mark.height / 2), receiptHasActivity: Boolean(prior.querySelector('.receipt [role="status"]')) };
  });
  assert.ok(thinking.frames > 10, 'Thinking visibly animates rather than looking stalled');
  assert.ok(thinking.below && thinking.alignment < 1 && !thinking.receiptHasActivity, 'Thinking has its own aligned row separate from the saved receipt');
  assert.ok(thinking.height <= 64 && thinking.stop, `Progress stays compact beside Stop: ${JSON.stringify(thinking)}`);
  await page.screenshot({ path: 'tmp/desktop/thinking.png' });
  const completedReply = conversation.handling[1];
  conversation.handling[1] = { ...completedReply, revision: completedReply.revision + 1, status: 'interpreting', consequences: [] };
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[1] })}\n\n`);
  await page.waitForFunction(() => document.querySelector('.messages > .conversation-turn:last-child .thinking-row:last-child'));
  await page.waitForFunction(() => {
    const row = document.querySelector('.messages > .conversation-turn:last-child .thinking-row:last-child');
    return row && Math.abs(row.getBoundingClientRect().height - row.firstElementChild.getBoundingClientRect().height - 1) < 1;
  });
  const finalThinking = await page.locator('.messages > .conversation-turn:last-child .thinking-row:last-child').evaluate(row => {
    const bounds = row.getBoundingClientRect(), status = row.querySelector('[role="status"]').getBoundingClientRect(), conversation = row.closest('.conversation').getBoundingClientRect();
    return { stop: Boolean(row.querySelector('.reply-control')), height: bounds.height, inset: bounds.left - conversation.left };
  });
  assert.ok(finalThinking.stop && finalThinking.height <= 64 && finalThinking.inset >= 0, `Final thinking state stays compact and aligned: ${JSON.stringify(finalThinking)}`);
  conversation.handling[1] = { ...completedReply, revision: completedReply.revision + 2 };
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[1] })}\n\n`);
  await page.waitForFunction(() => document.querySelectorAll('.thinking-row').length === 1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.thinking-mark .ui-icon').evaluate(mark => getComputedStyle(mark).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  conversation.handling[0] = { ...conversation.handling[0], revision: 3, status: 'handled' };
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: ++conversation.sequence, handling: conversation.handling[0] })}\n\n`);
  await page.locator('.thinking-row').waitFor({ state: 'detached' });
  await page.getByLabel('Message', { exact: true }).focus();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(250);
  const restingNote = await page.locator('.message').first().evaluate(row => {
    const text = row.querySelector('p').getBoundingClientRect();
    return { textWidth: text.width, gutter: row.getBoundingClientRect().right - row.querySelector('.receipt').getBoundingClientRect().right };
  });
  assert.ok(restingNote.gutter >= 23 && restingNote.gutter <= 25, 'Resting receipt aligns with the 24px right inset');
  await page.locator('.message').first().hover();
  await page.getByRole('button', { name: 'Inspect saved source' }).first().focus();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.message-actions')).opacity === '1' && getComputedStyle(document.querySelector('.message-actions')).transform === 'none');
  const hoveredNote = await page.locator('.message').first().evaluate(row => ({ textWidth: row.querySelector('p').getBoundingClientRect().width,
    gutter: row.getBoundingClientRect().right - row.querySelector('.message-actions').getBoundingClientRect().right,
    opacity: getComputedStyle(row.querySelector('.message-actions')).opacity }));
  assert.equal(hoveredNote.textWidth, restingNote.textWidth, 'Revealed actions do not shift or rewrap the message');
  assert.ok(hoveredNote.gutter >= 23 && hoveredNote.gutter <= 25, 'Actions retain the same right gutter');
  assert.equal(hoveredNote.opacity, '1');
  await page.screenshot({ path: 'tmp/desktop/note-actions.png' });
  await page.getByRole('button', { name: 'Inspect saved source' }).first().click();
  await page.getByRole('heading', { name: 'Qualifies' }).waitFor();
  await page.getByText('Participants', { exact: true }).click();
  await page.getByText('Compact report tables', { exact: true }).waitFor();
  await page.getByText('The report retained all original quotations.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Report reference.pdf' }).count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'Report design' }).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/knowledge-types.png' });
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  await page.locator('.memory-node').first().waitFor();
  assert.equal(await page.locator('.memory-node').count(), 6);
  await page.locator('.memory-neighborhood').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('.memory-neighborhood').evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'Connections fit their focused reader.');
  await page.screenshot({ path: 'tmp/desktop/memory-connections.png' });
  await page.getByRole('button', { name: 'More connections', exact: true }).click();
  await page.getByRole('button', { name: /Later feedback/ }).waitFor();
  await page.getByRole('button', { name: 'Previous connections', exact: true }).click();
  await page.getByRole('button', { name: /Compact report tables Source evidence/ }).click();
  await page.getByRole('button', { name: 'Selected record', exact: true }).click();
  await page.locator('.memory-record-text').filter({ hasText: 'Compact report tables' }).waitFor();
  await page.getByRole('button', { name: 'Back to original source', exact: true }).click();
  await page.locator('.memory-node').first().waitFor();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(460, 620));
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.memory-edges').evaluate(element => getComputedStyle(element).display), 'none');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('.memory-neighborhood').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/memory-connections-narrow.png' });
  await page.getByRole('button', { name: 'Delete source…', exact: true }).click();
  await page.getByRole('heading', { name: 'Delete this source?', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Delete source…', exact: true }).click();
  await page.getByText('Tasks stopped and cleared', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Delete permanently', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/deletion-review-narrow.png' });
  await audit(page, 'deletion-review-narrow');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await page.getByText('Removed from memory and future context.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Review checkpoints', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('region', { name: 'Source details' }).waitFor({ state: 'hidden' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByLabel('Message', { exact: true }).fill('Keep this draft through panel changes.');
  await page.locator('.model-trigger').click();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor();
  await page.waitForTimeout(50);
  assert.equal(await page.locator('.model-panel').evaluate(panel => getComputedStyle(panel).transform), 'none', 'Reduced motion skips panel translation');
  await openModelView(page, 'settings');
  await page.getByRole('tab', { name: 'Memory', exact: true }).click();
  await desktop.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    view.emit('will-resize'); view.setSize(460, 480); view.emit('resized');
  });
  // Electron returns from setSize before Chromium receives its resize. Radix correctly
  // closes a popup on that resize, so open it after the native bounds have settled.
  await page.waitForFunction(() => innerWidth === 460 && innerHeight === 480);
  await waitForStableViewport(page);
  await page.getByRole('combobox', { name: 'Dimensions', exact: true }).click();
  await page.getByRole('option', { name: '768', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/settings-narrow.png' });
  await audit(page, 'settings-narrow');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft through panel changes.');
  const cliModel = 'opencode/muse-spark-1.3-contributor-free';
  modelState.catalog.push({ id: cliModel, name: 'Muse Spark 1.3 via CLI', observedAt: new Date().toISOString(), modalities: ['text'], intelligence: null,
    endpoints: [{ provider: 'opencodecli', name: 'opencode CLI', price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: [], contextLength: 0 }] });
  modelState.zenPolicy = { revision: 'a'.repeat(64), text: 'Fixture terms: prompts and replies may be used for model training.', source: 'fixture', observedAt: new Date().toISOString() };
  await page.locator('.model-trigger').click();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor();
  await openModelView(page, 'models');
  await page.getByRole('button', { name: 'Refresh model information', exact: true }).click();
  // The CLI route is retired: it is not offered unless an older configuration still selects it.
  await page.locator('.model-groups button', { hasText: 'Free' }).click();
  assert.equal(await page.getByRole('radio', { name: /via CLI/ }).count(), 0, 'The retired CLI route is not offered');
  await openModelView(page, 'settings');
  const openCodeConnection = page.getByRole('region', { name: 'OpenCode connection', exact: true });
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click();
  await page.getByLabel('Zen API key').fill('fixture-zen-key');
  // A key can be saved without accepting the training terms; the terms only gate the models that need them.
  assert.equal(await openCodeConnection.getByRole('button', { name: 'Connect', exact: true }).isDisabled(), false);
  await page.getByRole('switch', { name: 'Allow Meta to train on prompts and replies' }).check();
  await openCodeConnection.getByRole('button', { name: 'Connect', exact: true }).click();
  await openCodeConnection.getByRole('button', { name: 'Update key', exact: true }).waitFor();
  assert.equal(modelState.connections.zen, true);
  assert.equal(await page.getByLabel('Zen API key').inputValue(), '');
  await page.getByRole('switch', { name: 'Allow Meta to train on prompts and replies' }).uncheck();
  await page.waitForFunction(() => !document.querySelector('.data-use input').checked);
  assert.equal(modelState.configuration.zenPolicy, undefined);
  await openModelView(page, 'models');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/zen-connection.png' });
  modelState.catalog.push({ id: 'codex/gpt-6-astra', name: 'GPT-6-Astra', observedAt: new Date().toISOString(), modalities: ['text'], intelligence: null,
    endpoints: [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: 0 }] });
  modelState.connections.codex = true;
  modelState.codex = { available: true, usedPercent: 18 };
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  await page.locator('.model-trigger').click();
  await page.getByRole('button', { name: 'Refresh model information', exact: true }).click();
  await openModelView(page, 'models');
  await page.locator('.model-groups button', { hasText: 'Subscription' }).click();
  await page.getByRole('radio', { name: /GPT-6-Astra/ }).click();
  await openModelView(page, 'settings');
  const codexConnection = page.getByRole('region', { name: 'Codex connection', exact: true });
  await codexConnection.waitFor();
  await page.getByRole('button', { name: 'Check connection', exact: true }).waitFor();
  assert.equal(await codexConnection.locator('input[type=password]').count(), 0, 'Subscription access must not ask for an API key');
  assert.equal(modelState.configuration.routes.find(route => route.model === 'codex/gpt-6-astra').charging, 'subscription');
  assert.equal(await page.getByRole('radio', { name: /GPT-6-Astra/, includeHidden: true }).locator('.model-price').textContent(), 'Subscription');
  await page.getByText('18% of current allowance used', { exact: true }).scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/codex-connection-narrow.png' });
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  const serverVersion = page.getByRole('region', { name: 'Server version', exact: true });
  await serverVersion.getByRole('heading', { name: 'Server version', exact: true }).waitFor();
  await serverVersion.getByText('Self-updated', { exact: false }).waitFor();
  await serverVersion.getByText('v0.5.8', { exact: true }).waitFor();
  await serverVersion.getByRole('button', { name: 'Restore previous version', exact: true }).click();
  // Restoring now goes through a version chooser that names the target before switching.
  await page.getByRole('dialog').getByRole('button', { name: /^Restore v/ }).click();
  await serverVersion.getByText('Previous version restored.', { exact: true }).waitFor();
  assert.equal(runtimeRestorations, 1);
  await page.screenshot({ path: 'tmp/desktop/runtime-recovery-narrow.png' });
  await audit(page, 'runtime-recovery-narrow');
  assert.equal(await page.getByRole('button', { name: 'Server version', exact: true }).count(), 0);
  const appVersion = page.getByRole('region', { name: 'App version', exact: true });
  await appVersion.getByRole('heading', { name: 'App version', exact: true }).waitFor();
  await appVersion.getByText('Self-updated', { exact: true }).waitFor();
  await appVersion.getByRole('button', { name: 'Restore previous version', exact: true }).click();
  await appVersion.getByText('Previous version restored.', { exact: true }).waitFor();
  assert.equal(engineRestorations, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/engine-recovery-narrow.png' });
  await page.getByRole('heading', { name: 'Keep a recovery copy', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Create checkpoint', exact: true }).click();
  await page.getByText('Checkpoint saved and verified.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Pin checkpoint', exact: true }).click();
  await page.getByRole('button', { name: 'Unpin checkpoint', exact: true }).waitFor();
  assert.equal(checkpointEntries[0].pinned, true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.ok(await page.getByRole('button', { name: 'Delete checkpoint', exact: true }).evaluate(button => innerWidth - button.getBoundingClientRect().right) >= 23);
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft through panel changes.');
  await page.screenshot({ path: 'tmp/desktop/recovery-narrow.png' });
  await page.getByRole('button', { name: 'Restore memory from checkpoint', exact: true }).click();
  await page.getByRole('heading', { name: 'Restore memory?', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Model settings', exact: true }).click();
  await page.getByRole('button', { name: 'Restore model settings', exact: true }).scrollIntoViewIfNeeded();
  await page.getByText('(paid)', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/restore-model-settings-narrow.png' });
  await page.getByRole('button', { name: 'Restore model settings', exact: true }).click();
  await page.getByText('Model settings restored.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Model settings', exact: true }).click();
  await page.getByRole('button', { name: 'Restore memory', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/restore-review-narrow.png' });
  await audit(page, 'restore-review-narrow');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Restore memory', exact: true }).click();
  await page.getByText('4 restored, 2 withdrawn.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Delete checkpoint', exact: true }).click();
  await page.getByText('Delete this pinned checkpoint?', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(checkpointEntries.length, 1);
  await page.getByRole('button', { name: 'Delete checkpoint', exact: true }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('heading', { name: 'Keep a recovery copy', exact: true }).waitFor();
  assert.equal(checkpointEntries.length, 0);
  await rail.getByRole('button', { name: 'Apps', exact: true }).click();
  await page.getByRole('heading', { name: 'Apps', exact: true }).waitFor();
  await page.getByRole('button', { name: /^Reading list/ }).click();
  await page.getByRole('cell', { name: 'The Left Hand of Darkness', exact: true }).waitFor();
  await page.getByRole('region', { name: 'App actions', exact: true }).waitFor();
  await page.getByLabel('Page', { exact: true }).fill('42');
  await page.getByRole('button', { name: 'Update page', exact: true }).click();
  const actionDeadline = Date.now() + 10000;
  while (!toolkitRequests && Date.now() < actionDeadline) await new Promise(resolve => setTimeout(resolve, 20));
  await page.waitForFunction(async () => !(await window.ada.state()).local.toolkit?.length);
  assert.equal(toolkitRequests, 1);
  await page.getByRole('button', { name: 'Refresh apps', exact: true }).click();
  await page.getByRole('cell', { name: '42', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Page', { exact: true }).inputValue(), '42', 'A state refresh retains action drafts.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Update page', exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await page.getByRole('button', { name: 'Update page', exact: true }).evaluate(button => innerWidth - button.getBoundingClientRect().right) >= 23);
  await page.screenshot({ path: 'tmp/desktop/apps-narrow.png' });
  await audit(page, 'apps-narrow');
  toolkitApp.hasView = true;
  await page.getByRole('button', { name: 'Refresh apps', exact: true }).click();
  const appFrame = page.frameLocator('iframe[title="Reading list"]');
  await appFrame.getByText('Page 42', { exact: true }).waitFor();
  const applicationFrame = page.frames().find(frame => frame.url().startsWith('ada-toolkit://'));
  assert.ok(applicationFrame);
  const boundaries = await applicationFrame.evaluate(async port => {
    let parentBlocked = false, networkBlocked = false;
    try { void parent.ada; } catch { parentBlocked = true; }
    try { await fetch(`http://127.0.0.1:${port}/forbidden`); } catch { networkBlocked = true; }
    return { parentBlocked, networkBlocked, bridge: typeof window.ada, node: typeof require };
  }, server.address().port);
  assert.deepEqual(boundaries, { parentBlocked: true, networkBlocked: true, bridge: 'undefined', node: 'undefined' });
  assert.equal(forbiddenRequests, 0);
  await appFrame.getByLabel('Draft note').fill('Keep this unsaved note.');
  await appFrame.getByRole('button', { name: 'Save page', exact: true }).click();
  await appFrame.getByText('Saved for execution', { exact: true }).waitFor();
  await page.waitForFunction(async () => !(await window.ada.state()).local.toolkit?.length);
  assert.equal(toolkitRequests, 2);
  await page.getByRole('button', { name: 'Refresh apps', exact: true }).click();
  await appFrame.getByText('Page 43', { exact: true }).waitFor();
  assert.equal(await appFrame.getByLabel('Draft note').inputValue(), 'Keep this unsaved note.');
  assert.equal(await applicationFrame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('iframe').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/custom-app-narrow.png' });
  await page.getByRole('button', { name: 'Open Reading list in a window', exact: true }).click();
  const floatingDeadline = Date.now() + 10000;
  while (!desktop.windows().some(view => view.url().includes('?application=')) && Date.now() < floatingDeadline) await new Promise(resolve => setTimeout(resolve, 20));
  const floating = desktop.windows().find(view => view.url().includes('?application='));
  assert.ok(floating, 'Opening an app creates its own window');
  await floating.getByRole('heading', { name: 'Reading list', exact: true }).waitFor();
  const floatingFrame = floating.frameLocator('iframe[title="Reading list"]');
  await floatingFrame.getByText('Page 43', { exact: true }).waitFor();
  assert.equal(await floating.evaluate(() => typeof window.ada), 'undefined', 'Floating apps do not receive the main desktop bridge');
  await floating.getByRole('button', { name: 'Keep on top', exact: true }).click();
  // The control updates after its native IPC promise resolves, not after the click is dispatched.
  await floating.waitForFunction(() => document.querySelector('button[aria-label="Keep on top"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await floating.getByRole('button', { name: 'Keep on top', exact: true }).getAttribute('aria-pressed'), 'true');
  const floatingTopDeadline = Date.now() + 5000;
  while (!await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL().includes('?application='))?.isAlwaysOnTop()) && Date.now() < floatingTopDeadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL().includes('?application='))?.isAlwaysOnTop()), true);
  await page.evaluate(() => window.ada.hide());
  assert.equal(await floating.isVisible('body'), true);
  await floatingFrame.getByRole('button', { name: 'Save page', exact: true }).click();
  await floatingFrame.getByText('Saved for execution', { exact: true }).waitFor();
  await floating.waitForFunction(async () => !(await window.adaPanel.state()).state.local.toolkit?.length);
  assert.equal(toolkitRequests, 3);
  await floating.screenshot({ path: 'tmp/desktop/floating-app.png' });
  await Promise.all([floating.waitForEvent('close'), floating.getByRole('button', { name: 'Close app window', exact: true }).click().catch(error => { if (!floating.isClosed()) throw error; })]);
  await desktop.evaluate(({ BrowserWindow }) => { const main = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); main.show(); main.focus(); });
  await appFrame.getByText('Page 43', { exact: true }).waitFor();
  assert.equal(await appFrame.getByLabel('Draft note').inputValue(), 'Keep this unsaved note.', 'Closing another view preserves this view and its document');
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft through panel changes.');
  await rail.getByRole('button', { name: 'Costs', exact: true }).click();
  await page.getByRole('heading', { name: 'Costs', exact: true }).waitFor();
  await page.getByText('Total recorded', { exact: true }).waitFor();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft through panel changes.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('.costs-models li').count(), 3);
  assert.equal(await page.locator('.costs-totals').innerText().then(text => text.includes('unknown cost')), true);
  await page.screenshot({ path: 'tmp/desktop/costs-narrow.png' });
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(680, 580));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(350);
  await page.waitForTimeout(400);
  const navBounds = await rail.locator('.navigation-rail').evaluate(nav => {
    const active = nav.querySelector('[aria-current]').getBoundingClientRect();
    const highlight = nav.querySelector('.rail-selection').getBoundingClientRect();
    return { left: Math.abs(active.top - highlight.top), width: Math.abs(active.height - highlight.height) };
  });
  assert.ok(navBounds.left < 1 && navBounds.width < 1, 'Navigation highlight follows selection after responsive resizing');
  await page.screenshot({ path: 'tmp/desktop/costs.png' });
  await audit(page, 'costs');
  await rail.screenshot({ path: 'tmp/desktop/navigation-rail.png' });
  await audit(rail, 'navigation-rail');
  await rail.emulateMedia({ forcedColors: 'active' });
  const selectedContrast = await rail.locator('button[aria-current]').evaluate(element => {
    const style = getComputedStyle(element); return { outline: style.outlineStyle, width: style.outlineWidth };
  });
  assert.equal(selectedContrast.outline, 'solid'); assert.equal(selectedContrast.width, '2px');
  await rail.screenshot({ path: 'tmp/desktop/navigation-high-contrast.png' });
  await rail.emulateMedia({ forcedColors: 'none' });
  await rail.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByRole('heading', { name: 'Memory', exact: true }).waitFor();
  await page.getByText('All memory', { exact: true }).waitFor();
  await page.getByRole('searchbox', { name: 'Search text', exact: true }).fill('compact');
  await page.getByRole('button', { name: /Compact report tables/ }).waitFor();
  assert.equal(await page.locator('.memory-result').count(), 1);
  await page.getByRole('button', { name: /Compact report tables/ }).click();
  assert.equal(await page.getByRole('region', { name: 'Memory connections', exact: true }).count(), 0, 'Reading memory does not require opening the graph.');
  await page.getByRole('tab', { name: 'Content', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'History', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('tab', { name: 'History', exact: true }).evaluate(tab => tab === document.activeElement), true, 'Record inspection follows keyboard selection.');
  await page.getByRole('button', { name: /Revision 2 \/ Current/ }).click();
  await page.getByText('Compact report tables with readable labels.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Older', exact: true }).click();
  await page.getByRole('button', { name: /Revision 1/ }).click();
  await page.getByText('Earlier wording, preserved as evidence.', { exact: true }).waitFor();
  await page.waitForTimeout(500);
  await page.locator('.revision-history').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/memory-history.png' });
  const memoryBounds = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds());
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(460, 620));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('.revision-history').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/memory-history-narrow.png' });
  await audit(page, 'memory-history-narrow');
  await desktop.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setBounds(bounds), memoryBounds);
  await page.getByRole('tab', { name: 'Processing', exact: true }).click();
  await page.getByText('Indexing failed', { exact: true }).waitFor();
  await page.getByText('Interpretation pending', { exact: true }).waitFor();
  await page.waitForTimeout(500);
  const processingInsets = await page.locator('.memory-inspection-body').evaluate(element => {
    const details = element.querySelector('.revision-details').getBoundingClientRect();
    const notice = element.querySelector('.inline-notice').getBoundingClientRect();
    return { left: Math.abs(details.left - notice.left), right: Math.abs(details.right - notice.right) };
  });
  assert.ok(processingInsets.left < 1 && processingInsets.right < 1, `Processing notices align with their section: ${JSON.stringify(processingInsets)}`);
  await page.getByText('The embedding response did not match the request.', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/memory-processing.png' });
  await audit(page, 'memory-processing');
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  await page.getByRole('region', { name: 'Memory connections', exact: true }).waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'tmp/desktop/memory-browser.png' });
  await page.getByRole('button', { name: 'Back to memory', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search text', exact: true }).fill('no-match-fixture');
  await page.getByText('No matching memories', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Imports', exact: true }).click();
  await page.getByText('Partially imported / 64 sources', { exact: true }).waitFor();
  assert.equal(await page.getByRole('progressbar', { name: 'Import progress for notes.jsonl' }).getAttribute('value'), '640');
  await page.getByRole('progressbar', { name: 'Import progress for notes.jsonl' }).scrollIntoViewIfNeeded();
  assert.equal(await page.locator('.memory-imports').evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'Import progress fits its destination.');
  await waitForStableViewport(page);
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').isVisible()), true, 'Import progress screenshot requires a visible native window');
  await page.screenshot({ path: 'tmp/desktop/import-progress.png' });
  await audit(page, 'import-progress');
  const railInsets = await rail.locator('.navigation-rail').evaluate(element => {
    const buttons = element.querySelectorAll('button'), box = element.getBoundingClientRect();
    return { top: buttons[0].getBoundingClientRect().top - box.top, bottom: box.bottom - buttons[buttons.length - 1].getBoundingClientRect().bottom };
  });
  assert.ok(Math.abs(railInsets.top - railInsets.bottom) <= 1, `Navigation insets must match: ${JSON.stringify(railInsets)}`);
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByText('No tasks yet.', { exact: true }).waitFor();
  const parentId = randomUUID();
  const fixtureTask = (goal, parentId = null, status = 'waiting') => ({ id: randomUUID(), parentId, sourceCommandId: null, goal, model,
    intent: 'run', status, revision: 1, continuation: status === 'completed' ? { result: { summary: 'Verified the source references.', files: [{ path: 'report.txt' }] } } : null,
    generation: null, waitReason: status === 'waiting' ? 'Waiting for child results.' : null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), dependencies: [] });
  conversation.tasks = [{ ...fixtureTask('Prepare the reading report'), id: parentId }, fixtureTask('Check source references', parentId, 'completed'), fixtureTask('Draft the comparison', parentId, 'running')];
  conversation.sequence = Math.max(conversation.sequence, 3);
  for (const task of conversation.tasks) {
    const event = { kind: 'task.changed', sequence: ++conversation.sequence, task };
    for (const client of eventClients) client.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  await page.waitForFunction(async () => (await window.ada.state()).snapshot.tasks?.length === 3);
  await page.reload();
  await page.getByRole('list', { name: 'Tasks', exact: true }).waitFor();
  assert.equal(await page.locator('ul[aria-label="Tasks"] > .task-row').count(), 1, 'Owned children are not separate top-level tasks.');
  await page.getByRole('region', { name: 'Subtasks of Prepare the reading report' }).waitFor();
  assert.equal(await page.locator('.task-children .task-row').count(), 2);
  await page.getByRole('button', { name: 'Check source references', exact: true }).click();
  await page.getByRole('tab', { name: 'Summary', exact: true }).click();
  await page.getByRole('button', { name: 'report.txt', exact: true }).click();
  const artifactDeadline = Date.now() + 10000;
  while (!desktop.windows().some(view => view.url().includes('?artifact=')) && Date.now() < artifactDeadline) await new Promise(resolve => setTimeout(resolve, 20));
  const artifactWindow = desktop.windows().find(view => view.url().includes('?artifact='));
  assert.ok(artifactWindow);
  await artifactWindow.getByRole('heading', { name: 'report.txt', exact: true }).waitFor();
  assert.equal(await artifactWindow.locator('pre').innerText(), 'Original report.\n<script>Not executed</script>');
  assert.equal(await artifactWindow.evaluate(() => typeof window.ada), 'undefined');
  const exportedFile = join(directory, 'exported-report.txt');
  await desktop.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, exportedFile);
  await artifactWindow.getByRole('button', { name: 'Save a copy', exact: true }).click();
  await artifactWindow.getByText('Copy saved', { exact: true }).waitFor();
  assert.equal(await readFile(exportedFile, 'utf8'), 'Original report.\n<script>Not executed</script>');
  assert.equal((await readdir(directory)).some(name => name.startsWith('.ada-export-')), false);
  await artifactWindow.screenshot({ path: 'tmp/desktop/delivered-file.png' });
  await Promise.all([artifactWindow.waitForEvent('close'), artifactWindow.getByRole('button', { name: 'Close file window', exact: true }).click().catch(error => { if (!artifactWindow.isClosed()) throw error; })]);
  await page.getByRole('tab', { name: 'Evidence', exact: true }).click();
  await page.getByRole('button', { name: source, exact: false }).click();
  await page.getByText('Preserve the original report instructions.', { exact: true }).waitFor();
  await page.screenshot({ path: 'tmp/desktop/task-context.png' });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Task thread', exact: true }).waitFor({ state: 'detached' });
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: 'tmp/desktop/delegated-tasks.png' });
  await audit(page, 'delegated-tasks');
  const browserTask = { ...fixtureTask('Sign in to the research library'), continuation: { version: 1, browserOwner: randomUUID() },
    waitReason: 'Sign in in the browser. Continue this task when you are done.' };
  conversation.tasks.push(browserTask);
  for (const client of eventClients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++conversation.sequence, task: browserTask })}\n\n`);
  await page.getByRole('button', { name: 'Sign in to the research library', exact: true }).waitFor();
  const openBrowser = page.getByRole('button', { name: 'Open browser', exact: true });
  await page.keyboard.press('Tab');
  await openBrowser.focus();
  assert.equal(await openBrowser.evaluate(element => element.matches(':focus-visible')), true);
  await openBrowser.press('Enter');
  await page.waitForTimeout(200);
  assert.equal(browserOpenRequests, 1);
  const browserRow = page.locator('.task-row').filter({ has: openBrowser });
  await browserRow.getByRole('button', { name: 'Continue task', exact: true }).waitFor();
  await browserRow.getByRole('button', { name: 'Stop task', exact: true }).waitFor();
  await openBrowser.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/browser-handoff.png' });
  await rail.getByRole('button', { name: 'Conversation', exact: true }).click();
  await page.getByRole('list', { name: 'Conversation', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Keep this draft through panel changes.');
  assert.equal(await page.locator('.navigation-rail, .view-navigation').count(), 0, 'No navigation tabs remain in the main window');
  assert.equal(await rail.evaluate(() => typeof window.ada), 'undefined', 'Rail has no conversation/model bridge');
  const railGeometry = await desktop.evaluate(async ({ BrowserWindow, screen }) => {
    const owner = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const rail = BrowserWindow.getAllWindows().find(view => view.webContents.getURL().endsWith('?navigation'));
    const original = owner.getBounds();
    owner.setPosition(original.x + 25, original.y + 18);
    await new Promise(resolve => setTimeout(resolve, 50));
    const moved = owner.getBounds(), follower = rail.getBounds();
    const area = screen.getDisplayMatching(moved).workArea;
    owner.setPosition(area.x, moved.y);
    owner.emit('moved');
    await new Promise(resolve => setTimeout(resolve, 50));
    const edge = { owner: owner.getBounds(), rail: rail.getBounds(), area };
    owner.setBounds(original);
    return { gap: moved.x - follower.x - follower.width, aligned: moved.y === follower.y, edge, parent: rail.getParentWindow() === owner };
  });
  assert.equal(railGeometry.gap, 12); assert.equal(railGeometry.aligned, true); assert.equal(railGeometry.parent, true);
  assert.ok(railGeometry.edge.rail.x >= railGeometry.edge.area.x, 'Rail remains reachable at the display edge');
  assert.equal(railGeometry.edge.owner.x - railGeometry.edge.rail.x - railGeometry.edge.rail.width, 12);
  await rail.getByRole('button', { name: 'Conversation', exact: true }).focus();
  await rail.keyboard.press('ArrowDown');
  assert.equal(await rail.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Tasks');
  await rail.keyboard.press('Enter');
  await page.getByRole('region', { name: 'Tasks', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('region', { name: 'Tasks', exact: true }).waitFor();
  await rail.reload();
  await rail.waitForFunction(() => document.querySelector('[aria-current]')?.getAttribute('aria-label') === 'Tasks');
  await rail.getByRole('button', { name: 'Devices', exact: true }).click();
  await page.getByRole('heading', { name: 'Devices', exact: true }).waitFor();
  assert.equal(await page.locator('.devices-content').getByLabel('Serper API key', { exact: true }).count(), 0, 'Devices has one provider settings destination instead of duplicate credentials');
  await page.getByRole('button', { name: 'Open model settings', exact: true }).click();
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor();
  assert.equal(await rail.getByRole('button', { name: 'Settings', exact: true }).getAttribute('aria-current'), 'page');
  await page.getByLabel('Serper API key', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
  await waitForStableViewport(page);
  await page.screenshot({ path: 'tmp/desktop/devices.png' });
  await audit(page, 'devices');
  await rail.getByRole('button', { name: 'Costs', exact: true }).click();
  await page.getByRole('heading', { name: 'Costs', exact: true }).waitFor();
  await rail.keyboard.press('Escape');
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL()), 'ada://app/index.html');
  if (process.argv.includes('--soak')) {
    await rail.getByRole('button', { name: 'Conversation', exact: true }).click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const samples = [], failures = [];
    const environment = await desktop.evaluate(({ app, screen }) => ({ electron: process.versions.electron, node: process.version,
      displays: screen.getAllDisplays().map(({ bounds, workArea, scaleFactor, displayFrequency }) => ({ bounds, workArea, scaleFactor, displayFrequency })), metrics: app.getAppMetrics() }));
    const started = Date.now();
    for (let cycle = 0; cycle < 100; cycle++) {
      const before = Date.now(), draft = `Keep this draft through repeated motion. Café 日本語 ${cycle}`;
      await page.getByLabel('Message', { exact: true }).fill(draft);
      await page.locator('.model-trigger').evaluate(button => button.click());
      await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor();
      await page.getByLabel('Message', { exact: true }).focus();
      await page.getByRole('dialog', { name: /^(Models|Settings)$/ }).waitFor({ state: 'hidden' });
      const observed = await page.getByLabel('Message', { exact: true }).evaluate(field => ({ value: field.value, focused: document.activeElement === field,
        nodes: document.querySelectorAll('*').length, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth }));
      if (observed.value !== draft || !observed.focused || observed.overflow) failures.push({ cycle, observed });
      samples.push({ cycle, elapsedMs: Date.now() - before, ...observed });
      if (cycle % 20 === 19) console.log(`UI motion soak: ${cycle + 1}/100 cycles`);
    }
    const final = await desktop.evaluate(({ app, BrowserWindow }) => ({ metrics: app.getAppMetrics(), windows: BrowserWindow.getAllWindows().length }));
    await writeFile('tmp/desktop/soak.json', JSON.stringify({ environment, final, elapsedMs: Date.now() - started, samples, failures,
      scope: '100 scripted packaged model-panel reversals with draft and focus checks. Timing is observational; no native frame, mixed-DPI, IME or hardware sleep claim.' }, null, 2));
    assert.deepEqual(failures, []); assert.equal(final.windows, 2, 'Repeated panel transitions must not accumulate native windows');
  }
  await page.getByRole('button', { name: 'Hide Ada', exact: true }).click();
  for (let check = 0; check < 40 && await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(view => view.isVisible())); check++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(view => view.isVisible())), false, 'Both windows hide together');
  await desktop.evaluate(({ BrowserWindow }) => { const owner = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); owner.show(); owner.focus(); });
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(view => view.isVisible())), true, 'Both windows reopen together');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL().endsWith('?navigation')).close());
  for (let check = 0; check < 40 && await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(view => view.isVisible())); check++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2, 'Closing the rail dismisses Ada without destroying navigation');
  assert.deepEqual(accessibility.flatMap(result => result.violations.map(rule => `${result.name}: ${rule.id} (${rule.nodes.length})`)), [], 'Accessibility violations; see tmp/desktop/accessibility.json');
  console.log('Costs, navigation, picker motion, selection, dropdown keyboard/placement, note gutters, reduced motion, draft continuity and manual resize passed.');
  }
} catch (error) {
  if (desktop) await desktop.windows().find(view => view.url() === 'ada://app/index.html')?.screenshot({ path: 'tmp/desktop/layout-failure.png' }).catch(() => {});
  throw error;
} finally {
  if (desktop) await desktop.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada layout '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
