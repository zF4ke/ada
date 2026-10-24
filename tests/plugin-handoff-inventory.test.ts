import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { atomicJson } from '../packages/plugins/src/files.ts';
import { digest } from '../packages/plugins/src/identity.ts';
import { PluginCompositionHandoff } from '../apps/server/src/self-change/plugin-handoff.ts';

const release = digest('base'), target = digest('target'), composition = digest('composition');
const reference = { id: 'fixture.palette', version: '1.0.0', digest: digest('palette') };
async function fixture(t: test.TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'ada-handoff-inventory-')); t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const server = new PluginSelections(home, release), desktop = new PluginSelections(home, release, 'desktop-plugins');
  await server.initializeIfAbsent([]); await desktop.initializeIfAbsent([]);
  return { server, desktop, handoff: new PluginCompositionHandoff(home, release) };
}
async function hide(selections: PluginSelections) {
  const state = await selections.read(); state.active.uninstalled = [reference]; await atomicJson(join(selections.root, 'selection.json'), state);
}
async function prepare(server: PluginSelections, handoff: PluginCompositionHandoff, removals = false) {
  const pending = (await server.prepare(1, [], 'build', removals ? [reference] : [])).pending!, id = randomUUID();
  await handoff.prepare({ id, createdAt: new Date().toISOString(), taskId: null, mode: 'adopt', target: { id: randomUUID(), hash: target }, expected: null, reason: 'Disposable inventory handoff.', pluginComposition: { pendingId: pending.id, expectedGeneration: 1, desired: [], buildCompositionDigest: composition } });
  return id;
}

for (const namespace of ['server', 'desktop'] as const) {
  test(`a ${namespace} reinstall before handoff preparation survives successful adoption and rollback`, async t => {
    const f = await fixture(t), selections = f[namespace]; await hide(selections); await selections.markInstalled(reference);
    const id = await prepare(f.server, f.handoff); await f.handoff.select(id); await f.handoff.restore(id);
    assert.deepEqual((await selections.read()).active.uninstalled ?? [], []);
  });
  test(`a ${namespace} reinstall after preparation rejects stale handoff selection`, async t => {
    const f = await fixture(t), selections = f[namespace]; await hide(selections);
    const id = await prepare(f.server, f.handoff); await selections.markInstalled(reference);
    await assert.rejects(f.handoff.select(id), /changed before release adoption/);
    assert.deepEqual((await selections.read()).active.uninstalled ?? [], []); assert.equal((await f.server.read()).active.releaseDigest, release);
  });
  test(`a ${namespace} reinstall after provisional selection blocks rollback without hiding the newer install`, async t => {
    const f = await fixture(t), selections = f[namespace]; await hide(selections);
    const id = await prepare(f.server, f.handoff); await f.handoff.select(id); await selections.markInstalled(reference);
    await assert.rejects(f.handoff.restore(id), /changed during recovery/);
    assert.deepEqual((await selections.read()).active.uninstalled ?? [], []); assert.equal((await f.server.read()).active.releaseDigest, target);
  });
}
test('handoff rollback recognizes its exact uninstall projection including durable removal intent', async t => {
  const f = await fixture(t), id = await prepare(f.server, f.handoff, true); await f.handoff.select(id);
  assert.deepEqual((await f.server.read()).active.uninstalled, [reference]);
  await f.handoff.restore(id); await f.handoff.restore(id); assert.deepEqual((await f.server.read()).active.uninstalled ?? [], []);
});
test('exact commit and rebind CAS reject marker changes made after their snapshot', async t => {
  const f = await fixture(t); await hide(f.server); const pending = (await f.server.prepare(1, [], 'build')).pending!, before = await f.server.read();
  await f.server.markInstalled(reference);
  await assert.rejects(f.server.commit(1, pending.id, { releaseDigest: target, buildCompositionDigest: composition }, before), /state changed before release adoption/);
  await hide(f.desktop); const desktop = await f.desktop.read(); await f.desktop.markInstalled(reference);
  await assert.rejects(f.desktop.rebindRelease(1, { releaseDigest: target, buildCompositionDigest: composition }, desktop), /state changed before release rebinding/);
  assert.equal((await f.desktop.read()).active.releaseDigest, release);
});
