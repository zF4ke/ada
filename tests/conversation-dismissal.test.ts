import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import type { Task } from '../packages/protocol/src/work.ts';
import { conversationTaskAnswers, hasConversationMessages } from '../packages/protocol/src/conversation-visibility.ts';
import type { Handling } from '../packages/protocol/src/interpretation.ts';

test('bulk dismissal retains standalone completed and failed answers after every input was dismissed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada standalone answers '));
  const inputId = randomUUID(), now = new Date().toISOString();
  const task = (status: Task['status'], extra: Partial<Task> = {}): Task => ({ id: randomUUID(), parentId: null, sourceCommandId: null,
    goal: `${status} standalone answer`, status, intent: 'run', model: 'fixture', revision: 1, generation: null, dependencies: [],
    waitReason: status === 'failed' ? 'The fixture failed.' : null, continuation: { result: { summary: `${status} result` } }, createdAt: now, updatedAt: now, ...extra });
  const completed = task('completed'), failed = task('failed'), running = task('running'), child = task('completed', { parentId: completed.id }),
    review = task('completed', { purpose: 'memory-review' }), sourced = task('completed', { sourceCommandId: inputId }), replied = task('completed', { continuation: null });
  completed.continuation = { result: { summary: 'completed result', files: [{ path: 'reports/retained.csv', hash: 'fixture', bytes: 1 }] } };
  const tasks = [completed, failed, running, child, review, sourced, replied];
  let events: ServerResponse | undefined;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ version: 1, sequence: 1, messages: [], tasks, handling: [{ commandId: inputId, revision: 1, status: 'handled', taskIds: [replied.id], consequences: [], taskReplies: [{ taskId: replied.id, ordinal: 0 }] }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const path = join(directory, 'input.json'), local = new LocalStateStore(path); await local.load();
  await local.change(state => ({ ...state, dismissed: [inputId], dismissedTasks: [running.id] }));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  try {
    client.start();
    for (let i = 0; client.state().connection !== 'connected'; i++) { assert.ok(i < 500); await new Promise(resolve => setTimeout(resolve, 5)); }
    const before = structuredClone(client.state().snapshot.tasks);
    await client.dismissAllInputs();
    const reopened = new LocalStateStore(path); await reopened.load();
    assert.deepEqual(reopened.read().dismissedTaskAnswers, [completed.id, failed.id]);
    assert.deepEqual(reopened.read().dismissed, [inputId]);
    assert.deepEqual(reopened.read().dismissedTasks, [running.id]);
    assert.deepEqual(client.state().snapshot.tasks, before, 'Message visibility must not mutate execution, status or task history.');
    assert.equal(hasConversationMessages(client.state().snapshot, new Set([inputId]), new Set()), true, 'Orphan answers alone enable the toolbar.');
    assert.equal(hasConversationMessages(client.state().snapshot, new Set([inputId]), new Set([completed.id, failed.id])), false);
    assert.deepEqual(conversationTaskAnswers(client.state().snapshot).map(task => task.id), [completed.id, failed.id, sourced.id]);
    await client.restoreTaskAnswer(completed.id);
    assert.deepEqual(local.read().dismissedTaskAnswers, [failed.id]);
    await client.dismissTaskAnswer(completed.id); await client.dismissTaskAnswer(completed.id);
    assert.deepEqual(local.read().dismissedTaskAnswers, [failed.id, completed.id], 'Individual dismissal is idempotent.');
    await assert.rejects(client.dismissTaskAnswer(sourced.id), /standalone/);
    await assert.rejects(client.dismissTaskAnswer(running.id), /standalone/);
    await assert.rejects(client.dismissTaskAnswer(child.id), /standalone/);
    await assert.rejects(client.restoreTaskAnswer(running.id), /dismissed/);
    for (const query of ['COMPLETED result', 'RETAINED.csv', 'fixture failed']) {
      const history = await client.dismissedConversation(undefined, query);
      assert.deepEqual(history.tasks?.map(task => task.id), [query === 'fixture failed' ? failed.id : completed.id]);
      assert.equal(hasConversationMessages(history, new Set([inputId]), new Set(local.read().dismissedTaskAnswers), true), true, 'Orphan history rows are not an empty history.');
    }
    assert.equal((await client.dismissedConversation(undefined, 'absent')).tasks?.length, 0);
    assert.equal((await client.dismissedConversation(10)).tasks?.length, 0, 'Standalone answers belong to the first history page only.');
  } finally {
    await client.dispose(); events?.end(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});

test('old local state defaults to visible answers and malformed answer identities leave saved state untouched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada answer state ')), path = join(directory, 'input.json');
  try {
    await writeFile(path, JSON.stringify({ version: 1, draft: 'Keep this draft.', outbox: [] }));
    const local = new LocalStateStore(path); await local.load(); assert.equal(local.read().dismissedTaskAnswers, undefined);
    for (const invalid of [false, {}, ['invalid'], [42]]) {
      await writeFile(path, JSON.stringify({ version: 1, draft: 'Keep this draft.', outbox: [], dismissedTaskAnswers: invalid }));
      await assert.rejects(new LocalStateStore(path).load(), /task answer view state/);
      assert.equal(local.read().draft, 'Keep this draft.');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('bulk dismissal acknowledges only selected findings and captures current inputs before delivery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada dismissal '));
  const inputId = randomUUID(), visible = randomUUID(), unseen = randomUUID(), later = randomUUID();
  const receipts = new Set<string>(), requests: string[] = [];
  let events: ServerResponse | undefined, held: ServerResponse | undefined, fail = true;
  const server = createServer(async (request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/conversation/page') {
      response.end(JSON.stringify({ version: 1, sequence: 1, messages: [{ kind: 'input.accepted', sequence: 1, commandId: inputId, receivedAt: new Date().toISOString(), content: 'Saved note.', handling: 'pending' }], handling: [{ commandId: inputId, revision: 1, status: 'handled', taskIds: [], consequences: [] }] })); return;
    }
    if (request.url === '/v1/knowledge/insights/ack') {
      let body = ''; for await (const chunk of request) body += chunk;
      const receipt = JSON.parse(body); requests.push(receipt.id);
      assert.equal(receipt.kind, 'dismissed');
      if (fail) { response.writeHead(503).end('{}'); return; }
      receipts.add(receipt.id); held = response; return;
    }
    response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = new LocalStateStore(join(directory, 'input.json')); await local.load();
  const port = (server.address() as import('node:net').AddressInfo).port;
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  async function until(check: () => boolean) { for (let i = 0; !check(); i++) { assert.ok(i < 500, 'Expected desktop state.'); await new Promise(resolve => setTimeout(resolve, 5)); } }
  try {
    client.start(); await until(() => !!events && client.state().connection === 'connected');
    await assert.rejects(client.dismissAllInputs([visible]), /acknowledge/);
    assert.deepEqual(local.read().dismissed ?? [], [], 'Failed delivery keeps chat available for retry.');
    fail = false;
    const pending = client.dismissAllInputs([visible, visible]); await until(() => !!held);
    events!.write(`data: ${JSON.stringify({ kind: 'input.accepted', sequence: 2, commandId: later, receivedAt: new Date().toISOString(), content: 'Arrived after clicking.', handling: 'pending' })}\n\n`);
    await until(() => client.state().snapshot.messages.some(message => message.commandId === later));
    held!.end('{}'); held = undefined; await pending;
    assert.deepEqual(local.read().dismissed, [inputId]);
    assert.ok(!local.read().dismissed!.includes(later));
    assert.deepEqual(requests, [visible, visible], 'Duplicate identities within one click produce one receipt.');
    assert.deepEqual([...receipts], [visible]); assert.ok(!receipts.has(unseen));
    const reopened = new LocalStateStore(join(directory, 'input.json')); await reopened.load();
    assert.deepEqual(reopened.read().dismissed, [inputId]);
    await assert.rejects(client.dismissAllInputs(['invalid']), /current page/);
    assert.equal(requests.length, 2, 'Invalid IPC input never dispatches a receipt.');
  } finally {
    held?.end('{}'); await client.dispose(); events?.end(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});


test('real client rejects active dismissal and rechecks resumed work after a bulk acknowledgment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada active dismissal '));
  const now = new Date().toISOString();
  const task = (status: Task['status'], extra: Partial<Task> = {}): Task => ({ id: randomUUID(), parentId: null, sourceCommandId: null,
    goal: `${status} fixture`, status, intent: 'run', model: 'fixture', revision: 1, generation: null, dependencies: [], waitReason: null,
    continuation: null, createdAt: now, updatedAt: now, ...extra });
  const root = task('completed'), child = task('running', { parentId: root.id }), completed = task('completed'), stopped = task('stopped'), failed = task('failed'),
    waiting = task('waiting', { intent: 'pause' }), recovering = task('recovering', { intent: 'stop' });
  const tasks = [root, child, completed, stopped, failed, waiting, recovering];
  const activeInput = randomUUID(), resumableInput = randomUUID(), pendingInput = randomUUID(), queuedInput = randomUUID(), laterInput = randomUUID();
  completed.sourceCommandId = resumableInput;
  const handling = (commandId: string, status: 'pending' | 'handled', taskIds: string[] = []) => ({ commandId, status, revision: 1, consequences: [], taskIds });
  const messages = [activeInput, resumableInput, pendingInput, queuedInput].map((commandId, index) => ({ kind: 'input.accepted', sequence: index + 1, commandId, receivedAt: now, content: commandId, handling: 'pending' }));
  let events: ServerResponse | undefined, held: ServerResponse | undefined;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/conversation/page') { response.end(JSON.stringify({ version: 1, sequence: 4, messages, tasks,
      handling: [handling(activeInput, 'handled', [root.id]), handling(resumableInput, 'handled', [completed.id]), handling(pendingInput, 'pending'), handling(queuedInput, 'handled')] })); return; }
    if (request.url === '/v1/knowledge/insights/ack') { held = response; return; }
    response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = new LocalStateStore(join(directory, 'input.json')); await local.load();
  const port = (server.address() as import('node:net').AddressInfo).port;
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  async function until(check: () => boolean) { for (let i = 0; !check(); i++) { assert.ok(i < 500, 'Expected dismissal fixture state.'); await new Promise(resolve => setTimeout(resolve, 5)); } }
  try {
    client.start(); await until(() => !!events && client.state().connection === 'connected');
    await local.change(state => ({ ...state, outbox: [{ command: { version: 1, conversationId: 'main', commandId: queuedInput, content: 'Still queued.' } }] }));
    for (const item of [root, child, waiting, recovering]) await assert.rejects(client.dismissTask(item.id), /Finish or stop/);
    for (const id of [activeInput, pendingInput, queuedInput]) await assert.rejects(client.dismissInput(id), /in progress/);
    const pending = client.dismissAllInputs([randomUUID()]); await until(() => !!held);
    const resumed = { ...completed, status: 'running', revision: 2 };
    events!.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: 5, task: resumed })}\n\n`);
    events!.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: 6, task: { ...child, status: 'completed', revision: 2 } })}\n\n`);
    events!.write(`data: ${JSON.stringify({ kind: 'input.accepted', sequence: 7, commandId: laterInput, receivedAt: now, content: 'New arrival.', handling: 'pending' })}\n\n`);
    await until(() => client.state().snapshot.sequence === 7);
    held!.end('{}'); held = undefined; await pending;
    assert.deepEqual(local.read().dismissed ?? [], [], 'Bulk completion rechecks resumed work and preserves pending, queued and newly arrived input.');
    assert.deepEqual(local.read().dismissedTaskAnswers, [failed.id], 'A parent answer protected at click time is not dismissed when its child finishes during acknowledgment.');
    await client.dismissAllTasks();
    assert.deepEqual(new Set(local.read().dismissedTasks), new Set([root.id, child.id, stopped.id]), 'Bulk dismissal preserves failed work and every ongoing task or ancestor.');
    await client.dismissTask(failed.id);
    assert.deepEqual(new Set(local.read().dismissedTasks), new Set([root.id, child.id, stopped.id, failed.id]), 'A failed terminal task can still be dismissed individually.');
    assert.equal(client.state().snapshot.tasks?.find(task => task.id === completed.id)?.status, 'running');
  } finally {
    held?.end('{}'); await client.dispose(); events?.end(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    assert.equal(join(directory, '..'), tmpdir()); await rm(directory, { recursive: true, force: true });
  }
});

test('old direct clarifications dismiss and restore without resolving questions or hiding active work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada clarification dismissal '));
  const old = randomUUID(), racing = randomUUID(), waitingInput = randomUUID(), pendingInput = randomUUID(), processingInput = randomUUID(), queuedInput = randomUUID();
  const receivedAt = '2026-10-20T10:00:00.000Z', ids = [old, racing, waitingInput, pendingInput, processingInput, queuedInput];
  const messages = ids.map((commandId, index) => ({ kind: 'input.accepted', sequence: index + 1, commandId, receivedAt, content: 'Synthetic input.', handling: 'pending' }));
  const clarification = (commandId: string): Handling => ({ commandId, revision: 1, status: 'needs_input', taskIds: [], consequences: [{ kind: 'clarify', text: 'Synthetic clarification.', span: { start: 0, end: 1, quote: 'S' } }] });
  const waiting: Task = { id: randomUUID(), parentId: null, sourceCommandId: waitingInput, goal: 'Synthetic waiting task.', purpose: 'owner', status: 'waiting', intent: 'run', model: 'fixture', revision: 1, generation: null, dependencies: [], waitReason: 'Owner answer needed.', continuation: { ownerQuestion: 'Synthetic task question.', ownerQuestionId: randomUUID() }, createdAt: receivedAt, updatedAt: receivedAt };
  const handling: Handling[] = [clarification(old), clarification(racing), { commandId: waitingInput, revision: 1, status: 'handled', taskIds: [waiting.id], consequences: [] },
    { commandId: pendingInput, revision: 1, status: 'pending', taskIds: [], consequences: [] }, { commandId: processingInput, revision: 1, status: 'interpreting', taskIds: [], consequences: [] }, clarification(queuedInput)];
  const original = structuredClone({ waiting, handling });
  const requests: string[] = [];
  let events: ServerResponse | undefined, held: ServerResponse | undefined;
  const server = createServer(async (request, response) => {
    requests.push(request.method + ' ' + request.url);
    if (request.url?.startsWith('/v1/events?')) { events = response;response.writeHead(200, { 'Content-Type': 'text/event-stream' });response.write(': connected\n\n');return; }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/conversation/page') {
      let body = '';for await (const chunk of request) body += chunk;
      const page = JSON.parse(body || '{}'), included = new Set<string>(page.included ?? []), excluded = new Set<string>(page.excluded ?? []);
      const selected = messages.filter(message => (!included.size || included.has(message.commandId)) && !excluded.has(message.commandId));
      response.end(JSON.stringify({ version: 1, sequence: 6, messages: selected, tasks: [waiting], handling: handling.filter(item => selected.some(message => message.commandId === item.commandId)) }));return;
    }
    if (request.url === '/v1/knowledge/insights/ack') { held = response;return; }
    response.end('{}');
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();assert.ok(address && typeof address !== 'string');
  const local = new LocalStateStore(join(directory, 'input.json'));await local.load();
  const client = new ConversationClient(local, async () => ({ version: 1, port: address.port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  const until = async (check: () => boolean) => { for (let count = 0; !check(); count++) { assert.ok(count < 500);await new Promise(done => setTimeout(done, 5)); } };
  try {
    client.start();await until(() => !!events && client.state().connection === 'connected');
    await local.change(state => ({ ...state, outbox: [{ command: { version: 1, conversationId: 'main', commandId: queuedInput, content: 'Still queued.' } }] }));
    await client.dismissInput(old);assert.deepEqual(local.read().dismissed, [old]);
    assert.equal(client.state().snapshot.handling?.find(item => item.commandId === old)?.status, 'needs_input');
    const history = await client.dismissedConversation();assert.ok(history.messages.some(message => message.commandId === old));
    await client.restoreInput(old);assert.ok(!local.read().dismissed?.includes(old));assert.ok(client.state().snapshot.messages.some(message => message.commandId === old));
    for (const id of [waitingInput, pendingInput, processingInput, queuedInput]) await assert.rejects(client.dismissInput(id), /in progress/);
    const bulk = client.dismissAllInputs([randomUUID()]);await until(() => !!held);
    const resumed: Handling = { ...clarification(racing), revision: 2, status: 'interpreting' };
    events!.write(`data: ${JSON.stringify({ kind: 'input.handled', sequence: 7, handling: resumed })}\n\n`);
    await until(() => client.state().snapshot.handling?.find(item => item.commandId === racing)?.status === 'interpreting');
    held!.end('{}');held = undefined;await bulk;
    assert.deepEqual(local.read().dismissed, [old], 'Bulk hiding rechecks a clarification that resumed processing while acknowledgment was pending.');
    assert.deepEqual({ waiting, handling }, original, 'No retained task question or interpretation is resolved or changed.');
    assert.ok(!requests.some(path => /\/v1\/(?:input|tasks\/command|knowledge\/delet)/.test(path)), 'Hiding must not dispatch an answer, stop, new input or knowledge deletion.');
    const reopened = new LocalStateStore(join(directory, 'input.json'));await reopened.load();assert.deepEqual(reopened.read().dismissed, [old]);
  } finally {
    held?.end('{}');await client.dispose();events?.end();server.closeAllConnections();await new Promise<void>(done => server.close(() => done()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada clarification dismissal '));await rm(directory, { recursive: true, force: true });
  }
});
