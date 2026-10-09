import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { taskQuestion } from '../packages/protocol/src/questions.ts';
import type { Task } from '../packages/protocol/src/work.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada task transport ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  return { directory, store, db, async close() {
    db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('task events retain revision-specific running anchors and fixed final durations', async t => {
  const f = await fixture();
  try {
    const times = ['2026-10-09T10:00:00Z', '2026-10-09T10:00:01Z', '2026-10-09T10:00:06Z'];
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(times[0]!) });
    const id = randomUUID();
    f.store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: id, goal: 'Clock fixture', model: 'fixture' });
    t.mock.timers.tick(1000);
    const claim = f.store.work.claim()!;
    t.mock.timers.tick(5000);
    f.store.work.advance(claim, 'completed', { version: 1, messages: [], result: { summary: 'Done', files: [] } }, null);
    const transitions = f.db.prepare('SELECT revision FROM task_transition WHERE task_id=? ORDER BY revision').all(id) as { revision: number }[];
    assert.equal(transitions.length, 3);
    const events = f.store.events(0).filter(event => event.kind === 'task.changed' && event.task.id === id);
    assert.equal(events.length, 3);
    const tasks = events.map(event => event.kind === 'task.changed' ? event.task : assert.fail());
    assert.equal(tasks[0]!.activeMs, 0); assert.equal(tasks[0]!.activeSince, null);
    assert.equal(tasks[1]!.activeMs, 0); assert.equal(tasks[1]!.activeSince, new Date(times[1]!).toISOString());
    assert.equal(tasks[2]!.activeMs, 5000); assert.equal(tasks[2]!.activeSince, null);
    assert.equal(f.store.snapshot().tasks!.find(task => task.id === id)!.activeMs, 5000);
  } finally { t.mock.timers.reset(); await f.close(); }
});

test('100 and 1000 completed task histories send compact task state without losing task identities or timers', async () => {
  const f = await fixture();
  try {
    const insert = f.db.prepare("INSERT INTO task(task_id,goal,model,intent,status,revision,created_at,updated_at,purpose,continuation) VALUES(?,?,?,'run','completed',3,?,?,'owner',?)");
    const transition = f.db.prepare('INSERT INTO task_transition(event_id,task_id,revision,kind,value,committed_at) VALUES(?,?,?,?,?,?)');
    const expected = new Set<string>(), privateHistory = 'Private working history. '.repeat(1500);
    let previous = 0;
    for (const count of [100, 1000]) {
      f.db.transaction(() => {
        for (let index = previous; index < count; index++) {
          const id = randomUUID(); expected.add(id);
          const task: Task = { id, parentId: null, sourceCommandId: null, goal: `Completed task ${index}`, model: 'fixture', intent: 'run', status: 'completed', revision: 3,
            continuation: { version: 1, messages: [{ role: 'assistant', content: privateHistory }], result: { summary: `Finished task ${index}`, files: [{ path: 'report.txt', hash: 'a'.repeat(64), bytes: 7 }] } },
            generation: null, waitReason: null, dependencies: [], purpose: 'owner', createdAt: '2026-09-30T10:00:00Z', updatedAt: '2026-09-30T10:00:05Z' };
          insert.run(id, task.goal, task.model, task.createdAt, task.updatedAt, JSON.stringify(task.continuation));
          for (const [revision, status, at] of [[1, 'ready', task.createdAt], [2, 'running', '2026-09-30T10:00:01Z'], [3, 'completed', task.updatedAt]] as const) {
            transition.run(randomUUID(), id, revision, 'task.fixture', JSON.stringify({ ...task, status, revision }), at);
          }
        }
      })();
      previous = count;
      const page = f.store.snapshot({ limit: 100 }), json = JSON.stringify(page), tasks = page.tasks!;
      assert.deepEqual(new Set(tasks.map(task => task.id)), expected);
      assert.ok(Buffer.byteLength(json) < count * 1000, 'Transport contains task metadata, not accumulated model histories.');
      assert.ok(!json.includes('Private working history'));
      for (const task of tasks) {
        assert.equal(task.activeMs, 4000); assert.equal(task.activeSince, null);
        const result = (task.continuation as { result: { summary: string; files: { path: string }[] } }).result;
        assert.match(result.summary, /^Finished task /); assert.equal(result.files[0]!.path, 'report.txt');
      }
      assert.ok(JSON.stringify(f.store.work.task(tasks[0]!.id)).includes(privateHistory), 'Internal execution history remains available.');
    }
  } finally { await f.close(); }
});

test('compact snapshots and events retain questions, relations, toolkit public results and explicit stopped controls', async () => {
  const f = await fixture();
  try {
    const owner = randomUUID(), questionId = randomUUID(), browser = randomUUID();
    f.store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: owner, goal: 'Choose a fixture result.', model: 'fixture' });
    const claim = f.store.work.claim()!;
    f.store.work.advance(claim, 'waiting', { version: 1, messages: [{ role: 'assistant', content: 'Private native working message.' }], ownerQuestion: 'Which result?', ownerQuestionId: questionId,
      ownerQuestionMode: 'single', ownerQuestionOptions: [{ label: 'First' }, { label: 'Second' }], browserOwner: browser }, 'Waiting for the owner.');
    const child = randomUUID(); f.store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: child, parent: { id: owner, revision: f.store.work.task(owner)!.revision }, goal: 'Child fixture.', model: 'fixture' });
    const sibling = randomUUID(); f.store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: sibling, parent: { id: owner, revision: f.store.work.task(owner)!.revision }, dependencies: [child], goal: 'Dependent fixture.', model: 'fixture' });
    const projected = f.store.snapshot({ limit: 100 }).tasks!;
    assert.equal(taskQuestion(projected.find(task => task.id === owner)!)?.id, questionId);
    assert.equal((projected.find(task => task.id === owner)!.continuation as { browserOwner: string }).browserOwner, browser);
    assert.equal(projected.find(task => task.id === sibling)!.parentId, owner); assert.deepEqual(projected.find(task => task.id === sibling)!.dependencies, [child]);
    const lastSequence = f.store.eventSequence();
    f.store.work.apply({ commandId: randomUUID(), kind: 'stop', taskId: owner, revision: f.store.work.task(owner)!.revision });
    const events = f.store.events(lastSequence);
    assert.ok(events.some(event => event.kind === 'task.changed' && event.task.id === owner && event.task.intent === 'stop'));
    assert.ok(!JSON.stringify(events).includes('Private native working message'));
    f.store.work.apply({ commandId: randomUUID(), kind: 'resume', taskId: owner, revision: f.store.work.task(owner)!.revision });
    assert.equal(f.store.snapshot({ limit: 100 }).tasks!.find(task => task.id === owner)!.intent, 'run');
    const direct = randomUUID(), result = { outcome: 'succeeded', value: { application: 'fixture-app', result: { visibleAnswer: 'Saved' }, events: [] } };
    f.db.prepare("INSERT INTO task(task_id,goal,model,intent,status,revision,created_at,updated_at,purpose,continuation) VALUES(?,'Application fixture','local/toolkit','run','completed',1,?,?,'owner',?)")
      .run(direct, '2026-09-30T10:00:00Z', '2026-09-30T10:00:00Z', JSON.stringify({ directToolkit: { application: 'fixture-app', input: { privateRequest: 'Omit input from transport.' } }, result, messages: [] }));
    const state = f.store.snapshot({ limit: 100 }).tasks!.find(task => task.id === direct)!.continuation as { directToolkit: { application: string }; result: unknown };
    assert.equal(state.directToolkit.application, 'fixture-app'); assert.deepEqual(state.result, result);
    assert.ok(!JSON.stringify(state).includes('privateRequest'));
  } finally { await f.close(); }
});

test('HTTP task controls and SSE use compact task state and a sequence-only cursor read', async () => {
  const f = await fixture(), task = randomUUID();
  f.store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: task, goal: 'HTTP fixture.', model: 'fixture' });
  const claim = f.store.work.claim()!;
  f.store.work.advance(claim, 'waiting', { version: 1, messages: [{ role: 'assistant', content: 'Private HTTP task history.' }], ownerQuestion: 'Proceed?', ownerQuestionId: randomUUID(), ownerQuestionMode: 'text', ownerQuestionOptions: [] }, 'Waiting.');
  f.db.close(); f.store.close();
  const originalSnapshot = Persistence.prototype.snapshot, originalSequence = Persistence.prototype.eventSequence;
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    server = await startServer(f.directory, { suspended: true, probe: true, devices: false });
    const headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' }, url = `http://127.0.0.1:${server.connection.port}`;
    let sequenceReads = 0;
    Persistence.prototype.snapshot = async () => { throw new Error('SSE must not load a snapshot.'); };
    Persistence.prototype.eventSequence = async function () { sequenceReads++; return originalSequence.call(this); };
    const abort = new AbortController(), stream = await fetch(`${url}/v1/events?after=0`, { headers, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]) });
    assert.equal(stream.status, 200); assert.equal(sequenceReads, 1);
    const reader = stream.body!.getReader(), decoder = new TextDecoder(); let evidence = '';
    while (!evidence.includes('Proceed?')) { const chunk = await reader.read(); assert.ok(!chunk.done); evidence += decoder.decode(chunk.value, { stream: true }); }
    assert.ok(!evidence.includes('Private HTTP task history'));
    abort.abort(); await reader.cancel().catch(() => {}); Persistence.prototype.snapshot = originalSnapshot;
    const response = await fetch(`${url}/v1/tasks`, { headers }), tasks = await response.text(); assert.ok(tasks.includes('Proceed?')); assert.ok(!tasks.includes('Private HTTP task history'));
    const current = (JSON.parse(tasks) as { tasks: Task[] }).tasks.find(item => item.id === task)!;
    const control = await fetch(`${url}/v1/tasks/command`, { method: 'POST', headers, body: JSON.stringify({ commandId: randomUUID(), kind: 'pause', taskId: task, revision: current.revision }) });
    assert.equal(control.status, 200); assert.ok(!(await control.text()).includes('Private HTTP task history'));
  } finally { Persistence.prototype.snapshot = originalSnapshot; Persistence.prototype.eventSequence = originalSequence; await server?.close(); assert.equal(dirname(resolve(f.directory)), resolve(tmpdir())); await rm(f.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
