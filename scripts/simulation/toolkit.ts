import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConversationStore } from '../../apps/server/src/store.ts';
import type { ToolkitManifest } from '../../packages/protocol/src/toolkit.ts';

/** Recorded application responses exercise real release/state/event transactions. */
export async function toolkitHistory(options: { directory: string; rounds: number; id(): string;
  current(): ConversationStore; reopen(): void; emit(kind: string, request: unknown, observation: unknown): void;
  world: { operation: string; value: string }[] }) {
  const { id, emit, current } = options;
  const start = () => {
    const taskId = id(); current().work.apply({ kind: 'start', commandId: id(), taskId, goal: 'Maintain a synthetic counter.', model: 'recorded' });
    return current().work.claim()!;
  };
  let claim = start();
  const admit = (adapter: string, request: unknown) => current().work.admit(claim, { id: id(), effectKey: id(), adapter, request, resources: [] }, id()).attempt;
  const manifest: ToolkitManifest = { format: 1, id: 'history-counter', version: '1', name: 'History counter', purpose: 'Synthetic persistence fixture.',
    entry: 'counter.mjs', files: ['counter.mjs'], initialState: { total: 0 },
    stateSchema: { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'], additionalProperties: false },
    actions: [{ name: 'add', description: 'Add a number.', input: { type: 'integer' }, output: { type: 'integer' } }],
    checks: [{ name: 'Add once', action: 'add', input: 1, state: { total: 0 }, expected: { state: { total: 1 }, result: 1, events: [{ type: 'added', value: 1 }] } }] };
  const versions = [manifest, { ...manifest, version: '2' }], releases: string[] = [];
  for (const version of versions) {
    const bytes = Buffer.from(JSON.stringify({ manifest: version, fixture: 'recorded-adapter' }));
    const asset = { hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, path: join(options.directory, `toolkit-${version.version}.json`) };
    await writeFile(asset.path, bytes); current().knowledge.registerAsset(asset);
    const attempt = admit('register_toolkit', { expectedRevision: current().toolkit.state(manifest.id)?.revision ?? null });
    const result = current().toolkit.register(claim, attempt.id, version, { hash: asset.hash, bytes: asset.bytes }, version.checks.map(check => ({ name: check.name, actual: check.expected })));
    releases.push(current().toolkit.state(manifest.id)!.releaseId); emit('toolkit.register', version.version, result);
  }
  let expected = 0, additions = 0;
  for (let round = 0; round < options.rounds; round++) {
    const before = current().toolkit.state(manifest.id)!;
    const amount = round % 5 - 2;
    const request = { application: manifest.id, releaseId: before.releaseId, expectedRevision: before.revision, action: 'add', input: amount };
    const attempt = admit('toolkit_action', request);
    const response = { state: { total: expected + amount }, result: expected + amount, events: [{ type: 'added', value: amount }] };
    if (round % 53 === 52) {
      const task = current().work.task(claim.taskId)!;
      current().work.apply({ kind: 'stop', commandId: id(), taskId: task.id, revision: task.revision });
      assert.throws(() => current().toolkit.commit(claim, attempt.id, manifest, before, 'add', response));
      assert.deepEqual(current().toolkit.state(manifest.id), before);
      emit('toolkit.stopped-result', { attemptId: attempt.id }, { unchangedRevision: before.revision });
      current().work.observe({ id: id(), attemptId: attempt.id, outcome: 'cancelled', released: true, result: { stopped: true } });
      claim = start();
      continue;
    }
    const result = current().toolkit.commit(claim, attempt.id, manifest, before, 'add', response);
    expected += amount; additions++; options.world.push({ operation: attempt.id, value: String(amount) });
    assert.deepEqual(current().toolkit.commit(claim, attempt.id, manifest, before, 'add', response), result);
    assert.deepEqual(current().toolkit.state(manifest.id)!.state, { total: expected });
    emit('toolkit.action-and-retry', request, result);
    if (round % 25 === 24) {
      const state = current().toolkit.state(manifest.id)!, version = Math.floor(round / 25) % 2;
      const restore = admit('restore_toolkit', { application: manifest.id, releaseId: releases[version], expectedRevision: state.revision });
      emit('toolkit.restore', { releaseId: releases[version] }, current().toolkit.restore(claim, restore.id, versions[version]!));
      assert.deepEqual(current().toolkit.state(manifest.id)!.state, { total: expected });
      options.reopen(); current().work.recover(); claim = current().work.claim()!;
      assert.ok(claim); assert.deepEqual(current().toolkit.state(manifest.id)!.state, { total: expected });
      emit('toolkit.reopen', {}, current().toolkit.state(manifest.id));
    }
  }
  let cursor = 0, observedAdditions = 0;
  for (;;) {
    const events = current().toolkit.events(manifest.id, cursor); if (!events.length) break;
    observedAdditions += events.filter(event => event.value.type === 'added').length;
    cursor = events.at(-1)!.sequence;
  }
  assert.equal(observedAdditions, additions);
  assert.equal(options.world.reduce((total, effect) => total + Number(effect.value), 0), expected);
  assert.equal(new Set(options.world.map(effect => effect.operation)).size, additions);
  emit('toolkit.world-verified', {}, { additions, total: expected, eventCursor: cursor });
}
