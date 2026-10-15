import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { storageFailureCode } from '../apps/server/src/storage-failure.ts';

test('storage diagnostics preserve only allowlisted codes', () => {
  assert.equal(storageFailureCode(Object.assign(new Error('private SQL'), { code: 'SQLITE_FULL' })), 'SQLITE_FULL');
  assert.equal(storageFailureCode(new Error('storage_failure')), 'storage_failure');
  assert.equal(storageFailureCode(Object.assign(new Error('token=private'), { code: 'private-secret' })), undefined);
});

test('a terminal scheduler fault makes health degraded without leaking diagnostics or blocking owner Stop and input', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada runtime fault '));
  const taskId = randomUUID(), seed = new ConversationStore(join(directory, 'ada.sqlite'));
  seed.work.apply({ kind: 'start', commandId: randomUUID(), taskId, goal: 'Wait for the fake scheduler check.', model: 'fixture' }); seed.close();
  const original = Persistence.prototype.work;
  t.mock.method(Persistence.prototype, 'work', function(this: Persistence, method: string, ...args: unknown[]) {
    if (method === 'claim') return Promise.reject(Object.assign(new Error('Private SQL and token=do-not-expose'), { code: 'SQLITE_FULL' }));
    return Reflect.apply(original, this, [method, ...args]);
  });
  let shutdown = false;
  const server = await startServer(directory, { probe: true, devices: false, onShutdown: () => { shutdown = true; } });
  try {
    const base = `http://127.0.0.1:${server.connection.port}`;
    const headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    let health: { runtimeFailed: boolean; componentFailures?: unknown[] } | undefined;
    for (let i = 0; i < 100; i++) {
      health = await (await fetch(`${base}/v1/health`, { headers })).json() as typeof health;
      if (health?.runtimeFailed) break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(health?.runtimeFailed, true);
    assert.deepEqual(health.componentFailures, [{ component: 'tasks', code: 'SQLITE_FULL' }]);
    assert.doesNotMatch(JSON.stringify(health), /Private SQL|do-not-expose/);
    const tasks = await (await fetch(`${base}/v1/tasks`, { headers })).json() as { tasks: { id: string; revision: number }[] };
    const task = tasks.tasks.find(task => task.id === taskId)!;
    const stop = await fetch(`${base}/v1/tasks/command`, { method: 'POST', headers, body: JSON.stringify({ kind: 'stop', commandId: randomUUID(), taskId, revision: task.revision }) });
    assert.equal(stop.status, 200, 'Scheduler degradation must leave Stop available');
    const input = await fetch(`${base}/v1/input`, { method: 'POST', headers, body: JSON.stringify({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Keep this owner note.' }) });
    assert.equal(input.status, 200, 'Scheduler degradation must not become a global input block');
    assert.equal((await fetch(`${base}/v1/shutdown`, { method: 'POST', headers, body: JSON.stringify({ confirm: true }) })).status, 200);
    for (let i = 0; i < 20 && !shutdown; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(shutdown, true, 'Explicit shutdown recovery remains available');
  } finally { await server.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});
