import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { JavaScriptSessions, javaScriptExecution, liveJavaScriptEffect, javascriptPolicy, type JavaScriptResult } from '../apps/server/src/work/javascript/index.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada JavaScript sessions '));
  const processes = new WindowsProcess(resolve('dist/server/AdaJob.exe'), javascriptPolicy.sessionProtocolBytes + 1_000_000);
  const options = { workerPath: resolve(process.env.ADA_JAVASCRIPT_TEST_WORKER ?? 'dist/server/javascript-worker.cjs'), processes };
  const sessions = new JavaScriptSessions(options), taskId = randomUUID();
  const evaluate = (code: string, extra: Record<string, unknown> = {}, signal = new AbortController().signal) =>
    sessions.execute(taskId, randomUUID(), 'javascript', { code, yield_time_ms: 10_000, ...extra }, directory, signal, async () => true);
  const control = (name: string, args: Record<string, unknown>, owner = taskId, authorize = async () => true) =>
    sessions.execute(owner, randomUUID(), name, args, directory, new AbortController().signal, authorize);
  return { directory, sessions, taskId, evaluate, control, processes, options, async close() {
    await sessions.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada JavaScript sessions '));
    await rm(directory, { recursive: true, force: true });
  } };
}
function resultText(value: JavaScriptResult) { return value.items.find(item => item.kind === 'result')?.text; }

test('real Node keeps lexical variables, functions and awaited module objects across task cells', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('let number = 20; const files = await import("node:fs/promises"); function increment(){return ++number}; console.log("café 日本語");');
    assert.equal(first.cell?.state, 'completed'); assert.equal(first.released, true); assert.equal(first.session.variablesRetained, true);
    assert.deepEqual(first.items, [{ kind: 'stdout', text: 'café 日本語\n' }]);
    const second = await f.evaluate('increment(); number + 1');
    assert.equal(second.session.id, first.session.id); assert.equal(resultText(second), '22');
    assert.equal(resultText(await f.evaluate('typeof files.readFile')), '"function"');
    assert.deepEqual(f.sessions.taskIds(), [f.taskId]); assert.equal(f.sessions.hasPending(f.taskId), false);
    assert.equal(await f.processes.probeReleased(first.session.id), false, 'An idle worker remains owned without an unfinished cell.');
    const third = await f.evaluate('nodeRepl.write({answer: number}); console.error("diagnostic"); ({ok:true})');
    assert.ok(third.items.some(item => item.kind === 'text' && item.text === '{"answer":21}'));
    assert.ok(third.items.some(item => item.kind === 'stderr' && item.text === 'diagnostic\n'));
    assert.equal(resultText(third), '{"ok":true}');
  } finally { await f.close(); }
});

test('yielded awaited cells poll to completion, expose incremental output and preserve an exact terminal result', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('console.log("before"); await new Promise(resolve=>setTimeout(resolve,250)); console.log("after"); 42', { yield_time_ms: 0 });
    assert.equal(first.cell?.state, 'running'); assert.equal(first.released, false); assert.equal(f.sessions.hasPending(f.taskId), true);
    await assert.rejects(f.evaluate('99'), /running JavaScript cell/);
    assert.ok(liveJavaScriptEffect({ id: first.cell!.id, adapter: 'javascript', outcome: 'succeeded', released: false, result: first, sentAt: new Date().toISOString() }));
    const last = await f.control('javascript_poll', { session_id: first.session.id, cell_id: first.cell!.id, yield_time_ms: 10_000 });
    assert.equal(last.cell?.state, 'completed'); assert.equal(last.released, true); assert.equal(resultText(last), '42');
    assert.match([...first.items, ...last.items].map(item => 'text' in item ? item.text : '').join(''), /before\nafter\n42/);
    const exact = await f.sessions.terminal(f.taskId, first.cell!.id);
    assert.equal(exact.items.map(item => item.kind === 'stdout' ? item.text : '').join(''), 'before\nafter\n');
    assert.deepEqual((await f.control('javascript_poll', { session_id: first.session.id, cell_id: first.cell!.id })).items, []);
    assert.equal(javaScriptExecution(first, true).released, true, 'Polling controls hold no evaluation lease themselves.');
  } finally { await f.close(); }
});

test('runtime, awaited and syntax failures return their real errors and do not erase healthy lexical state', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    await f.evaluate('let remembered = "survives"');
    for (const [code, message] of [
      ['throw new Error("specific failure")', 'specific failure'],
      ['await Promise.reject(new Error("awaited failure"))', 'awaited failure'],
      ['let = ;', 'Unexpected token'],
    ]) {
      const result = await f.evaluate(code!);
      assert.equal(result.cell?.state, 'failed'); assert.match(result.cell?.error?.message ?? '', new RegExp(message!));
      assert.equal(result.released, true); assert.equal(javaScriptExecution(result).outcome, 'failed');
      assert.equal(resultText(await f.evaluate('remembered')), '"survives"');
    }
  } finally { await f.close(); }
});

test('image helper writes actual verified bytes and returns a bounded file descriptor without base64 prompt output', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSioAAAAASUVORK5CYII=';
    const result = await f.evaluate(`await nodeRepl.emitImage(Buffer.from(${JSON.stringify(data)},'base64'));`);
    const image = result.items.find(item => item.kind === 'image'); assert.ok(image && image.kind === 'image');
    const bytes = await readFile(join(f.directory, image.path));
    assert.equal(image.mediaType, 'image/png'); assert.equal(image.bytes, bytes.length);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), image.hash);
    assert.equal(bytes.toString('base64'), data); assert.ok(JSON.stringify(result).length < 3000); assert.ok(!JSON.stringify(result).includes(data));
    const wrong = await f.evaluate('await nodeRepl.emitImage({bytes:Buffer.from("text"),mimeType:"image/png"})');
    assert.equal(wrong.cell?.state, 'failed'); assert.match(wrong.cell?.error?.message ?? '', /PNG/);
  } finally { await f.close(); }
});

test('large output and returned objects have explicit bounded omission metadata', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const output = await f.evaluate('console.log("x".repeat(200000));');
    assert.equal(output.cell?.state, 'completed'); assert.ok(output.cell.omittedBytes >= 168_000);
    assert.ok(JSON.stringify(output).length < 70_000);
    const value = await f.evaluate('({text:"y".repeat(100000)})');
    const item = value.items.find(item => item.kind === 'result'); assert.ok(item && item.kind === 'result');
    assert.equal(item.truncated, true); assert.equal(item.text.length, javascriptPolicy.resultCharacters);
    assert.equal(resultText(await f.evaluate('7')), '7', 'Output limits do not invent lost variable state.');
  } finally { await f.close(); }
});

test('sessions and cells reject cross-task controls before authorizing any action', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const result = await f.evaluate('let privateObject = {value:12};'); let authorizations = 0;
    await assert.rejects(f.control('javascript_reset', { session_id: result.session.id }, randomUUID(), async () => { authorizations++; return true; }), /unavailable for this task/);
    await assert.rejects(f.control('javascript_poll', { session_id: result.session.id, cell_id: randomUUID() }), /does not belong/);
    assert.equal(authorizations, 0); assert.equal(resultText(await f.evaluate('privateObject.value')), '12');
    const files = new WorkspaceFiles(f.directory); await files.initialize();
    const resources = await f.sessions.prepare(f.taskId, 'javascript', { code: '1' }, files);
    assert.ok(resources.some(resource => resource.key === 'local' && resource.mode === 'write'));
    assert.deepEqual(await f.sessions.prepare(f.taskId, 'javascript_reset', { session_id: result.session.id }, files), []);
    await assert.rejects(f.sessions.prepare(f.taskId, 'javascript', { code: '1', timeout_ms: -1 }, files), /timeout/);
  } finally { await f.close(); }
});

test('reset and task cancellation kill persistent workers and their descendants, then a fresh session has no phantom variables', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const descendant = 'setTimeout(()=>require("node:fs").writeFileSync("escaped.txt","bad"),800)';
    const first = await f.evaluate(`let oldVariable=23; require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(descendant)}],{stdio:"ignore"}); "spawned"`);
    assert.equal(first.cell?.state, 'completed');
    const reset = await f.control('javascript_reset', { session_id: first.session.id });
    assert.equal(reset.released, true); assert.equal(reset.session.variablesRetained, false); assert.match(reset.resetReason!, /explicitly reset/);
    assert.equal(await f.processes.probeReleased(first.session.id), true);
    await delay(900); assert.equal(await access(join(f.directory, 'escaped.txt')).then(() => true, () => false), false);
    await assert.rejects(f.evaluate('oldVariable', { session_id: first.session.id }), /closed/);
    const fresh = await f.evaluate('typeof oldVariable'); assert.equal(resultText(fresh), '"undefined"'); assert.notEqual(fresh.session.id, first.session.id);
    await f.sessions.cancelTask(f.taskId); assert.equal(await f.processes.probeReleased(fresh.session.id), true);
    assert.deepEqual(f.sessions.taskIds(), []);
  } finally { await f.close(); }
});

test('Stop during an awaited cell cancels its worker and releases the active evaluation', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('await new Promise(resolve=>setTimeout(resolve,30000))', { yield_time_ms: 0 });
    assert.equal(first.cell?.state, 'running'); await f.sessions.cancelTask(f.taskId);
    const terminal = await f.sessions.terminal(f.taskId, first.cell!.id);
    assert.equal(terminal.cell?.state, 'cancelled'); assert.equal(terminal.released, true); assert.equal(terminal.session.variablesRetained, false);
  } finally { await f.close(); }
});

test('an infinite synchronous loop times out from the host and cannot block the server event loop', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('while(true) {}', { yield_time_ms: 0, timeout_ms: 150 });
    const terminal = await f.sessions.terminal(f.taskId, first.cell!.id);
    assert.equal(terminal.session.state, 'closed'); assert.equal(terminal.released, true); assert.match(terminal.resetReason!, /exceeded 150 ms/);
    assert.equal(resultText(await f.evaluate('typeof notCreated')), '"undefined"');
  } finally { await f.close(); }
});

test('fresh authorization is required for each cell and no stopped evaluation writes a file', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('let setupValue=1');
    const denied = await f.sessions.execute(f.taskId, randomUUID(), 'javascript', { code: 'require("node:fs").writeFileSync("denied.txt","bad")' },
      f.directory, new AbortController().signal, async () => false);
    assert.equal(denied.session.variablesRetained, false); assert.equal(denied.released, true);
    assert.equal(await access(join(f.directory, 'denied.txt')).then(() => true, () => false), false);
    assert.equal(await f.processes.probeReleased(first.session.id), true);
    const aborted = new AbortController(); aborted.abort(new Error('Owner stopped'));
    await assert.rejects(f.evaluate('1', {}, aborted.signal), /Owner stopped/);
  } finally { await f.close(); }
});

test('a new registry after restart rejects old session identities and never recreates their variables', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('let notDurable = "old state"'); await f.sessions.close();
    const restarted = new JavaScriptSessions(f.options);
    try {
      await assert.rejects(restarted.execute(f.taskId, randomUUID(), 'javascript', { code: 'notDurable', session_id: first.session.id },
        f.directory, new AbortController().signal, async () => true), /unavailable.*restart/);
      const recovered = await restarted.recover(first.cell!.id, first.session.id); assert.equal(recovered?.released, true);
      assert.match(JSON.stringify(recovered), /not replayed/);
      const fresh = await restarted.execute(f.taskId, randomUUID(), 'javascript', { code: 'typeof notDurable' }, f.directory, new AbortController().signal, async () => true);
      assert.equal(resultText(fresh), '"undefined"');
      await restarted.retain(new Set()); assert.deepEqual(restarted.taskIds(), []);
    } finally { await restarted.close(); }
  } finally { await f.close(); }
});

test('late output stays explicitly background evidence, with visible omission counts', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    await f.evaluate('setTimeout(()=>console.log("background"+"x".repeat(50000)),30); "scheduled"');
    await delay(100);
    const next = await f.evaluate('nodeRepl.write("current cell"); 9');
    assert.equal(resultText(next), '9'); assert.ok(next.background.some(item => 'text' in item && item.text.startsWith('background')));
    assert.ok(next.backgroundOmittedBytes > 0); assert.ok(!next.items.some(item => 'text' in item && item.text.startsWith('background')));
  } finally { await f.close(); }
});

test('an already aborted poll cancels its existing worker rather than leaving hidden running state', { timeout: 20_000 }, async () => {
  const f = await fixture();
  try {
    const first = await f.evaluate('await new Promise(resolve=>setTimeout(resolve,30000))', { yield_time_ms: 0 });
    const abort = new AbortController(); abort.abort(new Error('Owner stopped'));
    await assert.rejects(f.sessions.execute(f.taskId, randomUUID(), 'javascript_poll', { session_id: first.session.id, cell_id: first.cell!.id },
      f.directory, abort.signal, async () => true), /Owner stopped/);
    assert.equal(await f.processes.probeReleased(first.session.id), true); assert.equal(f.sessions.hasPending(f.taskId), false);
  } finally { await f.close(); }
});
