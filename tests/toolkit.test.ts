import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ToolkitPrograms } from '../apps/server/src/toolkit/programs.ts';
import type { ToolkitManifest } from '../packages/protocol/src/toolkit.ts';
import { validateResponse, validateManifest } from '../apps/server/src/toolkit/manifest.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { startServer } from '../apps/server/src/http.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';

const program = `let text=''; for await (const chunk of process.stdin) text+=chunk;
const {input,state}=JSON.parse(text); const total=state.total+input.amount;
console.log(JSON.stringify({state:{total},result:total,events:[{type:'added',value:input.amount}]}));`;
const manifest: ToolkitManifest = { format: 1, id: 'fixture-counter', version: '1', name: 'Counter', purpose: 'Track an accumulated total.', entry: 'counter.mjs', files: ['counter.mjs'],
  initialState: { total: 0 }, stateSchema: { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'], additionalProperties: false },
  actions: [{ name: 'add', description: 'Add an integer.', input: { type: 'object', properties: { amount: { type: 'integer' } }, required: ['amount'], additionalProperties: false }, output: { type: 'integer' } }],
  checks: [{ name: 'Add to existing state', action: 'add', input: { amount: 3 }, state: { total: 2 }, expected: { state: { total: 5 }, result: 5, events: [{ type: 'added', value: 3 }] } },
    { name: 'Subtract', action: 'add', input: { amount: -7 }, state: { total: 2 }, expected: { state: { total: -5 }, result: -5, events: [{ type: 'added', value: -7 }] } }] };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada toolkit ')), path = join(directory, 'ada.sqlite');
  const persistence = new Persistence(path); await persistence.ready;
  const taskId = randomUUID();
  await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Build a reusable counter, then add five.', model: 'fixture' });
  const claim = (await persistence.work('claim', []))!, tools = new LocalTools(directory), files = tools.workspace(taskId); await files.initialize();
  await files.write('counter.mjs', program, null, new AbortController().signal);
  await files.write('manifest.json', JSON.stringify(manifest), null, new AbortController().signal);
  const admit = async (name: string, args: Record<string, unknown>) => (await persistence.work('admit', claim,
    { id: randomUUID(), effectKey: randomUUID(), adapter: name, request: args, resources: await tools.prepare(taskId, name, args) }, randomUUID())).attempt;
  const run = async (name: string, args: Record<string, unknown>, signal = new AbortController().signal) => {
    const attempt = await admit(name, args);
    return tools.toolkit(persistence, claim, attempt.id, name, args, signal);
  };
  return { directory, path, persistence, taskId, claim, tools, files, run, admit, async close() {
    await tools.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada toolkit '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('verified toolkit artifacts execute independently of the build workspace and preserve versioned state', async () => {
  const f = await fixture();
  try {
    const registered = await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null });
    assert.equal(registered.outcome, 'succeeded', JSON.stringify(registered.result));
    const state = (await f.persistence.toolkit('state', manifest.id))!;
    assert.deepEqual(state.state, { total: 0 });
    const original = await f.files.read('counter.mjs');
    await f.files.write('counter.mjs', 'throw new Error("Changed build workspace");', original.hash, new AbortController().signal);
    const args = { application: manifest.id, releaseId: state.releaseId, expectedRevision: state.revision, action: 'add', input: { amount: 5 } };
    const added = await f.run('toolkit_action', args);
    assert.equal(added.outcome, 'succeeded', JSON.stringify(added.result));
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 5 });
    const stale = await f.run('toolkit_action', args); assert.equal(stale.outcome, 'failed');
    assert.equal((await f.persistence.toolkit('events', manifest.id)).length, 1);
    assert.deepEqual(await readdir(join(f.directory, 'toolkit-runs')), []);
    const changed = await f.files.read('counter.mjs'); await f.files.write('counter.mjs', program, changed.hash, new AbortController().signal);
    const oldManifest = await f.files.read('manifest.json');
    await f.files.write('manifest.json', JSON.stringify({ ...manifest, version: '2' }), oldManifest.hash, new AbortController().signal);
    const upgraded = await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: 2 });
    assert.equal(upgraded.outcome, 'succeeded', JSON.stringify(upgraded.result));
    const next = (await f.persistence.toolkit('state', manifest.id))!;
    assert.equal(next.revision, 3); assert.notEqual(next.releaseId, state.releaseId); assert.deepEqual(next.state, { total: 5 });
    const listed = await f.run('list_toolkit', {}); assert.equal(listed.outcome, 'succeeded');
    assert.equal((await f.persistence.toolkit('list')).length, 2);
    const release = (await f.persistence.toolkit('release', next.releaseId))!;
    const plan = await f.persistence.deletionPlan([release.recordId]);
    assert.deepEqual(plan.toolkitApplications, [manifest.id]); assert.ok(plan.taskIds.includes(f.taskId));
    await f.persistence.work('recover');
    const currentPlan = await f.persistence.deletionPlan([release.recordId]);
    await f.persistence.eraseKnowledge(randomUUID(), [release.recordId], currentPlan.fingerprint);
    assert.equal(await f.persistence.toolkit('state', manifest.id), undefined);
    assert.deepEqual(await f.persistence.toolkit('list'), []);
    const db = new Database(f.path);
    try { assert.equal((db.prepare('SELECT count(*) AS n FROM toolkit_event').get() as { n: number }).n, 0); }
    finally { db.close(); }
  } finally { await f.close(); }
});

test('custom application views come from the exact retained active release', async () => {
  const f = await fixture(), signal = new AbortController().signal;
  try {
    assert.throws(() => validateManifest({ ...manifest, view: { entry: 'missing.html' } }), /HTML file/);
    const html = '<!doctype html><title>Counter</title><p>Verified interface</p>';
    await f.files.write('view.html', html, null, signal);
    const source = await f.files.read('manifest.json');
    await f.files.write('manifest.json', JSON.stringify({ ...manifest, files: [...manifest.files, 'view.html'], view: { entry: 'view.html' } }), source.hash, signal);
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null })).outcome, 'succeeded');
    const state = (await f.persistence.toolkit('state', manifest.id))!, programs = new ToolkitPrograms(f.directory);
    const view = await f.files.read('view.html'); await f.files.write('view.html', '<p>Changed workspace</p>', view.hash, signal);
    assert.deepEqual(await programs.view(f.persistence, manifest.id, state.releaseId), { html, releaseId: state.releaseId });
    assert.equal((await programs.catalog(f.persistence))[0]?.hasView, true);
    await assert.rejects(programs.view(f.persistence, manifest.id, randomUUID()), /no longer active/);
    const prior = await f.files.read('manifest.json');
    await f.files.write('manifest.json', JSON.stringify({ ...manifest, version: '2' }), prior.hash, signal);
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: state.revision })).outcome, 'succeeded');
    await assert.rejects(programs.view(f.persistence, manifest.id, state.releaseId), /no longer active/);
    assert.equal((await programs.catalog(f.persistence))[0]?.hasView, false);
  } finally { await f.close(); }
});

test('failed checks and failed atomic receipts cannot publish a toolkit release', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    const old = await f.files.read('counter.mjs');
    await f.files.write('counter.mjs', program.replace('state.total+input.amount', '0'), old.hash, new AbortController().signal);
    const failed = await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null });
    assert.equal(failed.outcome, 'failed'); assert.deepEqual(await f.persistence.toolkit('list'), []);
    const changed = await f.files.read('counter.mjs'); await f.files.write('counter.mjs', program, changed.hash, new AbortController().signal);
    db.exec("CREATE TRIGGER reject_toolkit_receipt BEFORE INSERT ON operation_observation WHEN json_extract(NEW.value,'$.outcome')='succeeded' BEGIN SELECT RAISE(ABORT,'fixture receipt failure'); END");
    const aborted = await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null });
    assert.equal(aborted.outcome, 'failed', JSON.stringify(aborted.result));
    assert.deepEqual(await f.persistence.toolkit('list'), []); assert.equal(await f.persistence.toolkit('state', manifest.id), undefined);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally { db.close(); await f.close(); }
});

test('owner application actions use durable task execution without a configured model and retries do not repeat effects', { timeout: 30000 }, async () => {
  const f = await fixture(); let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null })).outcome, 'succeeded');
    await f.persistence.work('advance', f.claim, 'completed', null, null);
    server = await startServer(f.directory);
    const base = `http://127.0.0.1:${server.connection.port}`, headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    const catalogResponse = await fetch(`${base}/v1/toolkit`, { headers }); assert.equal(catalogResponse.status, 200);
    const catalog = await catalogResponse.json() as { application: string; name: string; releaseId: string; revision: number }[];
    assert.equal(catalog.length, 1); assert.equal(catalog[0]?.name, 'Counter');
    const app = catalog[0]!, commandId = randomUUID();
    const request = { commandId, action: { application: app.application, releaseId: app.releaseId, expectedRevision: app.revision, action: 'add', input: { amount: 7 } } };
    const post = (body: unknown) => fetch(`${base}/v1/toolkit/action`, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal((await post(request)).status, 200); assert.equal((await post(request)).status, 200);
    const deadline = Date.now() + 10000;
    while ((await f.persistence.work('task', commandId))?.status !== 'completed' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal((await f.persistence.work('task', commandId))?.status, 'completed');
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 7 });
    const attempts = await f.persistence.work('attempts', commandId);
    assert.deepEqual(attempts.map(attempt => attempt.adapter), ['toolkit_action']);
    assert.equal((await post(request)).status, 200);
    assert.equal((await post({ ...request, action: { ...request.action, input: { amount: 8 } } })).status, 409);
    assert.equal((await f.persistence.toolkit('events', manifest.id)).length, 1);
    // Recreate the desktop with an unacknowledged command whose action already completed.
    // A lost acknowledgement must not repeat the application effect on reconnect.
    const localPath = join(f.directory, 'desktop', 'input.json');
    const offline = new LocalStateStore(localPath); await offline.load();
    await offline.change(state => ({ ...state, toolkit: [{ command: request }] }));
    const reopened = new LocalStateStore(localPath); await reopened.load();
    const desktop = new ConversationClient(reopened, async () => server!.connection);
    try {
      assert.deepEqual(reopened.read().toolkit?.[0]?.command, request);
      desktop.start();
      const delivered = Date.now() + 10000;
      while (reopened.read().toolkit?.length && Date.now() < delivered) await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(reopened.read().toolkit?.length, 0);
      assert.equal((await f.persistence.work('attempts', commandId)).length, 1);
      assert.equal((await f.persistence.toolkit('events', manifest.id)).length, 1);
      assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 7 });
    } finally { await desktop.dispose(); }
    const staleId = randomUUID(); assert.equal((await post({ ...request, commandId: staleId })).status, 200);
    const staleDeadline = Date.now() + 10000;
    while ((await f.persistence.work('task', staleId))?.status !== 'failed' && Date.now() < staleDeadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal((await f.persistence.work('task', staleId))?.status, 'failed');
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 7 });
    assert.equal((await f.persistence.work('attempts', staleId)).length, 1);
  } finally { await server?.close(); await f.close(); }
});

test('toolkit restoration preserves newer data, rejects incompatible old schemas, and commits its receipt atomically', async () => {
  const f = await fixture(), db = new Database(f.path), signal = new AbortController().signal;
  try {
    const initial = await f.files.read('manifest.json');
    const restricted = { ...manifest, stateSchema: { ...manifest.stateSchema, properties: { total: { type: 'integer', maximum: 5 } } } };
    await f.files.write('manifest.json', JSON.stringify(restricted), initial.hash, signal);
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null })).outcome, 'succeeded');
    const previous = (await f.persistence.toolkit('state', manifest.id))!;
    const old = await f.files.read('manifest.json');
    await f.files.write('manifest.json', JSON.stringify({ ...manifest, version: '2' }), old.hash, signal);
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: previous.revision })).outcome, 'succeeded');
    const upgraded = (await f.persistence.toolkit('state', manifest.id))!;
    assert.equal((await f.run('toolkit_action', { application: manifest.id, releaseId: upgraded.releaseId, expectedRevision: upgraded.revision, action: 'add', input: { amount: 9 } })).outcome, 'succeeded');
    const newer = (await f.persistence.toolkit('state', manifest.id))!;
    const incompatible = await f.run('restore_toolkit', { application: manifest.id, releaseId: previous.releaseId, expectedRevision: newer.revision });
    assert.equal(incompatible.outcome, 'failed');
    assert.deepEqual(await f.persistence.toolkit('state', manifest.id), newer);
    assert.equal((await f.run('toolkit_action', { application: manifest.id, releaseId: newer.releaseId, expectedRevision: newer.revision, action: 'add', input: { amount: -7 } })).outcome, 'succeeded');
    const compatible = (await f.persistence.toolkit('state', manifest.id))!;
    const args = { application: manifest.id, releaseId: previous.releaseId, expectedRevision: compatible.revision };
    db.exec("CREATE TRIGGER reject_restore_receipt BEFORE INSERT ON operation_observation WHEN json_extract(NEW.value,'$.outcome')='succeeded' BEGIN SELECT RAISE(ABORT,'fixture restoration receipt failure'); END");
    assert.equal((await f.run('restore_toolkit', args)).outcome, 'failed');
    assert.deepEqual(await f.persistence.toolkit('state', manifest.id), compatible);
    assert.equal((await f.persistence.toolkit('events', manifest.id)).length, 2);
    db.exec('DROP TRIGGER reject_restore_receipt');
    assert.equal((await f.run('restore_toolkit', args)).outcome, 'succeeded');
    const restored = (await f.persistence.toolkit('state', manifest.id))!;
    assert.equal(restored.releaseId, previous.releaseId); assert.equal(restored.revision, compatible.revision + 1);
    assert.deepEqual(restored.state, { total: 2 });
    assert.equal((await f.run('restore_toolkit', args)).outcome, 'failed');
    assert.equal((await f.persistence.toolkit('events', manifest.id)).length, 3);
    assert.equal((await f.run('toolkit_action', { application: manifest.id, releaseId: restored.releaseId, expectedRevision: restored.revision, action: 'add', input: { amount: 3 } })).outcome, 'succeeded');
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 5 });
  } finally { db.close(); await f.close(); }
});

test('unreleased execution stays uncertain and never publishes state', async () => {
  const f = await fixture();
  try {
    const args = { manifestPath: 'manifest.json', expectedRevision: null }, attempt = await f.admit('register_toolkit', args);
    const runner = new ToolkitPrograms(f.directory, { run: async (_request, _signal, authorize) => {
      await authorize(); return { outcome: 'uncertain', started: true, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
    } });
    const result = await runner.execute(f.persistence, f.claim, attempt.id, 'register_toolkit', args, new AbortController().signal);
    assert.equal(result.outcome, 'uncertain'); assert.equal(result.released, false); assert.deepEqual(await f.persistence.toolkit('list'), []);
    assert.throws(() => validateResponse({ ...manifest, actions: [{ ...manifest.actions[0]!, output: {} }] }, 'add', { state: { total: 0 }, events: [] }), /invalid/);
  } finally { await f.close(); }
});

test('Stop cancels an active toolkit process and releases competing work without committing its state', { timeout: 30000 }, async () => {
  const f = await fixture(), abort = new AbortController();
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  const process = new WindowsProcess();
  const runner = new ToolkitPrograms(f.directory, { run: (request, signal, authorize) => process.run(request, signal, authorize, (_channel, text) => { if (text.includes('ready')) started(); }) });
  let pending: ReturnType<ToolkitPrograms['execute']> | undefined;
  try {
    const original = await f.files.read('counter.mjs');
    const waitingProgram = program.replace('const total=state.total+input.amount;', "if(input.amount===99){console.log('ready');await new Promise(()=>setInterval(()=>{},1000));} const total=state.total+input.amount;");
    await f.files.write('counter.mjs', waitingProgram, original.hash, abort.signal);
    assert.equal((await f.run('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null })).outcome, 'succeeded');
    const state = (await f.persistence.toolkit('state', manifest.id))!;
    const args = { application: manifest.id, releaseId: state.releaseId, expectedRevision: state.revision, action: 'add', input: { amount: 99 } };
    const attempt = await f.admit('toolkit_action', args);
    pending = runner.execute(f.persistence, f.claim, attempt.id, 'toolkit_action', args, abort.signal);
    await running;
    const otherId = randomUUID();
    await f.persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: otherId, goal: 'Add two to the existing counter.', model: 'fixture' });
    const otherClaim = (await f.persistence.work('claim', []))!;
    assert.equal(otherClaim.taskId, otherId);
    const otherArgs = { ...args, input: { amount: 2 } }, resources = await f.tools.prepare(otherId, 'toolkit_action', otherArgs);
    const request = { id: randomUUID(), effectKey: randomUUID(), adapter: 'toolkit_action', request: otherArgs, resources };
    await assert.rejects(f.persistence.work('admit', otherClaim, request, randomUUID()), /resource_conflict/);
    const task = (await f.persistence.work('task', f.taskId))!;
    await f.persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    abort.abort();
    const result = await pending;
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true);
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 0 });
    assert.deepEqual(await f.persistence.toolkit('events', manifest.id), []);
    const next = (await f.persistence.work('admit', otherClaim, request, randomUUID())).attempt;
    const resumed = await f.tools.toolkit(f.persistence, otherClaim, next.id, 'toolkit_action', otherArgs, new AbortController().signal);
    assert.equal(resumed.outcome, 'succeeded', JSON.stringify(resumed.result));
    assert.deepEqual((await f.persistence.toolkit('state', manifest.id))?.state, { total: 2 });
    assert.deepEqual(await readdir(join(f.directory, 'toolkit-runs')), []);
  } finally { abort.abort(); await pending; await f.close(); }
});
