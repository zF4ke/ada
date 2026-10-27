import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

for (const adapter of ['discover_tools', 'calendar_write_event', 'calendar_write_task'])
for (const mode of ['run', 'pause', 'stop'] as const) test(`startup releases interrupted ${adapter} without losing committed exposure or ${mode} intent`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada discovery recovery ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path), coordinator: WorkCoordinator | undefined;
  try {
    const task = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Discover a needed tool.', model: 'fixture' })[0]!;
    const claim = store.work.claim()!;
    const admit = (request: unknown) => store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'discover_tools', request, resources: [] }, randomUUID()).attempt;
    const committed = admit({ names: ['browser_open'] });
    store.work.discoverTools(claim, committed.id);
    const committedReceipt = store.work.attempt(committed.id)!;
    const interrupted = adapter === 'discover_tools' ? admit({ families: ['imports'] }) : store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter,
      request: { action: 'create', ...(adapter === 'calendar_write_event' ? { calendarId: 'primary', summary: 'Fixture', start: '2026-10-21', end: '2026-10-22' } : { taskListId: 'list', title: 'Fixture' }) }, resources: [{ key: 'google/calendar', mode: 'write' }] }, randomUUID()).attempt;
    if (mode !== 'run') store.work.apply({ kind: mode, commandId: randomUUID(), taskId: task.id, revision: store.work.task(task.id)!.revision });
    store.close(); store = new ConversationStore(path);
    const persistence = {
      work: async (method: string, ...args: unknown[]) => Reflect.apply(Reflect.get(store.work, method), store.work, args),
      importing: async (method: string, ...args: unknown[]) => Reflect.apply(Reflect.get(store.importing, method), store.importing, args),
    } as unknown as Persistence;
    const models = { invoke: async () => { throw new Error('Startup must not invoke a model.'); }, attempt: async () => undefined, cancel() {} };
    const tools = new LocalTools(directory);
    coordinator = new WorkCoordinator(persistence, models, tools);
    await coordinator.suspend();
    await coordinator.initialize();
    const recovered = store.work.attempt(interrupted.id)!;
    assert.equal(recovered.outcome, 'failed');
    assert.equal(recovered.released, true);
    assert.equal(recovered.sentAt, null);
    assert.match((recovered.result as { error: string }).error, /interrupted/i);
    if (adapter !== 'discover_tools') {
      assert.equal((recovered.result as { effectMayHaveOccurred: boolean }).effectMayHaveOccurred, true);
      assert.equal((recovered.result as { retryable: boolean }).retryable, false);
    }
    assert.deepEqual(store.work.discoveredTools(task.id), ['browser_open']);
    assert.deepEqual(store.work.attempt(committed.id), committedReceipt);
    assert.equal(store.work.task(task.id)!.intent, mode);
    assert.equal(store.work.task(task.id)!.status, mode === 'run' ? 'ready' : mode === 'pause' ? 'waiting' : 'stopped');
    const next = store.work.claim();
    assert.equal(next?.taskId, mode === 'run' ? task.id : undefined);
  } finally {
    await coordinator?.close(); store.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada discovery recovery '));
    await rm(directory, { recursive: true, force: true });
  }
});
