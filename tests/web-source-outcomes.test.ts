import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { omittedTaskReceipt, projectTaskHistory } from '../apps/server/src/work/history-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

async function fixture(run: (f: { persistence: Persistence; tools: LocalTools; base: string; slow: Promise<void> }) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada source outcomes '));
  let sawSlow!: () => void;
  const slow = new Promise<void>(resolve => { sawSlow = resolve; });
  const server = createServer((request, response) => {
    if (request.url === '/slow') { sawSlow(); return; }
    if (request.url === '/blocked') { response.writeHead(403).end(); return; }
    if (request.url === '/redirect') { response.writeHead(302, { Location: '/blocked' }).end(); return; }
    if (request.url === '/missing') { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ verified: true, version: '4.2' }));
  });
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')));
  try {
    await persistence.ready; await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    await run({ persistence, tools, base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, slow });
  } finally {
    await tools.close(); await persistence.close(); server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada source outcomes '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('real source adapter fails an unavailable batch and preserves mixed-batch successes and original provenance', async () => fixture(async ({ persistence, tools, base }) => {
  const task = randomUUID(), signal = new AbortController().signal;
  const failed = await tools.readWebSources(persistence, task, { sources: [{ url: base + '/blocked' }, { url: base + '/missing' }] }, signal);
  assert.equal(failed.outcome, 'failed'); assert.equal(failed.released, true);
  const failure = failed.value as { partial: boolean; sources: { ok: boolean; status: number }[] };
  assert.equal(failure.partial, false); assert.deepEqual(failure.sources.map(source => [source.ok, source.status]), [[false, 403], [false, 404]]);
  const mixed = await tools.readWebSources(persistence, task, { sources: [{ url: base + '/blocked' }, { url: base + '/good' }] }, signal);
  assert.equal(mixed.outcome, 'succeeded');
  const value = mixed.value as { partial: boolean; sources: { ok: boolean; data?: unknown; retained?: { source: { recordId: string; revisionId: string }; original: { recordId: string; revisionId: string; hash: string } } }[] };
  assert.equal(value.partial, true); assert.equal(value.sources[0]!.ok, false); assert.deepEqual(value.sources[1]!.data, { verified: true, version: '4.2' });
  const retained = value.sources[1]!.retained!;
  assert.match(retained.original.hash, /^[a-f0-9]{64}$/);
  assert.equal((await persistence.knowledge('inspect', retained.source.recordId, retained.source.revisionId))?.kind, 'source');
  assert.equal((await persistence.knowledge('inspect', retained.original.recordId, retained.original.revisionId))?.kind, 'asset');
  const successful = await tools.readWebSources(persistence, task, { sources: [{ url: base + '/good' }] }, signal);
  assert.equal(successful.outcome, 'succeeded'); assert.equal((successful.value as { partial: boolean }).partial, false);
}));

test('cancelling an in-flight real source batch rejects instead of reporting success', async () => fixture(async ({ persistence, tools, base, slow }) => {
  const controller = new AbortController();
  const reading = tools.readWebSources(persistence, randomUUID(), { sources: [{ url: base + '/slow' }] }, controller.signal);
  const rejected = assert.rejects(reading, /cancelled fixture/);
  await slow; controller.abort(new Error('cancelled fixture')); await rejected;
}));

function historyGroup(messages: ChatMessage[], name: string, value: unknown) {
  const id = randomUUID();
  messages.push({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] },
    { role: 'tool', tool_call_id: id, content: JSON.stringify(value) });
  return id;
}
test('projected mixed source receipts keep exact failed routes, status and errors after successful bodies disappear', () => {
  const blocked = 'https://fixture.test/blocked', redirected = 'https://fixture.test/redirected';
  const value = { operationId: randomUUID(), outcome: 'succeeded', result: { partial: true, sources: [
    { requestedUrl: blocked, url: redirected, ok: false, status: 403, error: 'HTTP 403. This route is unavailable.' },
    { requestedUrl: 'https://fixture.test/good', ok: true, text: 'Large original evidence. '.repeat(5000), retained: { source: { recordId: 'original', revisionId: 'exact' } } },
  ] } };
  const messages: ChatMessage[] = [{ role: 'user', content: 'Find a supported public source.' }];
  const call = historyGroup(messages, 'read_web_sources', value);
  for (let i = 0; i < 12; i++) historyGroup(messages, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'Independent evidence. '.repeat(350) } });
  const canonical = JSON.stringify(messages), request = { messages, tools: [{ type: 'function' as const, function: { name: 'read_task_history', description: 'Read exact evidence.', parameters: {} } }] };
  const projected = projectTaskHistory(request), receipt = JSON.parse(String(projected.messages.find(message => message.tool_call_id === call)!.content));
  assert.equal(receipt.resultOmitted, true); assert.equal(receipt.result.partial, true);
  assert.deepEqual(receipt.result.failedSources, [{ requestedUrl: blocked, url: redirected, status: 403, error: 'HTTP 403. This route is unavailable.' }]);
  assert.equal(receipt.result.failedSourceCount, 1); assert.equal(receipt.result.failedSourcesOmitted, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(receipt.result.failedSources)) <= 2048);
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) <= 16 * 1024); assert.equal(JSON.stringify(messages), canonical);
  assert.equal(receipt.retrieval.operationId, value.operationId);
  const compacted = omittedTaskReceipt(receipt)!;
  assert.deepEqual(compacted.result.failedSources, receipt.result.failedSources, 'A smaller aged preview must keep failed routes.');
  assert.equal(compacted.result.failedSourceCount, 1); assert.equal(compacted.result.failedSourcesOmitted, 0);
  assert.deepEqual(omittedTaskReceipt(compacted)!.result, compacted.result, 'Repeating the same smaller projection is stable.');
});

test('failed-source summaries are bounded, disclose omissions and never truncate a URL into a different route', () => {
  const long = 'https://fixture.test/' + 'long'.repeat(1000);
  const sources = [{ requestedUrl: long, ok: false, status: 404, error: 'Not found.' },
    ...Array.from({ length: 7 }, (_, i) => ({ requestedUrl: `https://fixture.test/${i}`, ok: false, status: 403, error: 'Denied 🧠 '.repeat(1000) }))];
  const receipt = omittedTaskReceipt({ operationId: randomUUID(), outcome: 'failed', result: { sources, partial: false } })!;
  assert.ok(Buffer.byteLength(JSON.stringify(receipt)) <= 2048);
  const failures = receipt.result.failedSources as { requestedUrl: string; status: number; error: string; errorTruncated?: boolean }[];
  assert.ok(failures.length > 0); assert.equal(receipt.result.failedSourceCount, 8);
  assert.equal(receipt.result.failedSourcesOmitted, 8 - failures.length);
  assert.ok(failures.every(item => sources.some(source => source.requestedUrl === item.requestedUrl)));
  assert.ok(!JSON.stringify(receipt).includes(long.slice(0, 1000)));
  assert.ok(failures.every(item => item.status === 403 && item.errorTruncated));
  assert.deepEqual(omittedTaskReceipt(receipt)!.result, receipt.result, 'Repeated projection retains the original failed-source count and truncation markers.');
  const allOmitted = omittedTaskReceipt({ operationId: randomUUID(), outcome: 'failed', result: { sources: sources.slice(0, 1), partial: false } })!;
  assert.deepEqual(allOmitted.result.failedSources, []); assert.equal(allOmitted.result.failedSourcesOmitted, 1);
  assert.deepEqual(omittedTaskReceipt(allOmitted)!.result, allOmitted.result, 'An oversized route remains an explicit omission after reconstruction.');
});

test('coordinator journals the real failed read and continues with a different public source', { timeout: 15000 }, async () => fixture(async ({ persistence, tools, base }) => {
  const attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  let phase = 0;
  const models = { async invoke(raw: unknown) {
    const request = raw as { id: string; model: string; messages: ChatMessage[] };
    const receipt = request.messages.filter(message => message.role === 'tool').at(-1);
    let name = 'read_web_sources', args: Record<string, unknown> = { sources: [{ url: base + '/blocked' }] };
    if (phase++ === 1) {
      const failed = JSON.parse(String(receipt!.content)); assert.equal(failed.outcome, 'failed'); assert.equal(failed.result.sources[0].status, 403);
      args = { sources: [{ url: base + '/good' }] };
    } else if (phase > 2) {
      const success = JSON.parse(String(receipt!.content)); assert.equal(success.outcome, 'succeeded'); assert.equal(success.result.sources[0].data.verified, true);
      name = 'finish_task'; args = { outcome: 'completed', summary: 'Verified through the accessible alternate source.', files: [], evidence: [success.operationId] };
    }
    const call = { id: randomUUID(), name, arguments: args };
    const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
      usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [call],
      continuation: { role: 'assistant', content: null, tool_calls: [{ id: call.id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
    attempts.set(result.id, result); return result;
  }, async attempt(id: string) { return attempts.get(id); }, cancel() {}, async contextWindow() { return 128000; } };
  const coordinator = new WorkCoordinator(persistence, models, tools, 1, () => 5);
  coordinator.on('fault', error => faults.push(error));
  try {
    await coordinator.initialize(); const taskId = randomUUID();
    await coordinator.command({ commandId: randomUUID(), kind: 'start', taskId, goal: 'Find an accessible public source and verify the version.', model: 'fixture' });
    const started = Date.now();
    while ((await persistence.work('task', taskId))?.status !== 'completed') {
      assert.ok(Date.now() - started < 10000, `Task did not finish: ${JSON.stringify(faults.map(String))}`); await delay(10);
    }
    const reads = (await persistence.work('attempts', taskId)).filter(attempt => attempt.adapter === 'read_web_sources');
    assert.deepEqual(reads.map(attempt => [attempt.outcome, attempt.released]), [['failed', true], ['succeeded', true]]);
    assert.equal(phase, 3); assert.deepEqual(faults, []);
  } finally { await coordinator.close(); }
}));
