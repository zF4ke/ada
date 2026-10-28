import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createModelConfigurationMutator, updateModelRoute } from '../apps/desktop/src/renderer/model-configuration-mutations.ts';
import type { ModelConfiguration, ModelState } from '../packages/protocol/src/models.ts';

const codex = 'codex/gpt-6.1-sol', other = 'codex/gpt-6-astra';
const deferred = () => { let resolve!: () => void; return { promise: new Promise<void>(done => { resolve = done; }), resolve: () => resolve() }; };
function fixture() {
  let configuration: ModelConfiguration = { version: 1, selected: codex, routes: [{ model: codex, providers: [], charging: 'subscription', effort: 'medium' }, { model: other, providers: [], charging: 'subscription' }], embedding: null };
  const revision = () => createHash('sha256').update(JSON.stringify(configuration)).digest('hex');
  const state = (): ModelState => ({ configuration: structuredClone(configuration), configurationRevision: revision(), configured: true, catalog: [], liveVerified: [], embeddingMetadata: null });
  let reads = 0, writes = 0;
  const gates = { beforeWrite: async () => {} };
  const mutate = createModelConfigurationMutator({ models: async () => { reads++; return state(); }, configureModels: async (next, expected) => {
    writes++; await gates.beforeWrite();
    if (expected !== revision()) return { configurationConflict: true };
    configuration = structuredClone(next); return state();
  } });
  return { mutate, gates, state, counts: () => ({ reads, writes }), external: (change: (current: ModelConfiguration) => ModelConfiguration) => { configuration = change(structuredClone(configuration)); } };
}

test('overlapping web, reasoning, selection, provider, memory and local edits preserve each intent after slow saves', async () => {
  const f = fixture(), entered = deferred(), release = deferred();
  let first = true;
  f.gates.beforeWrite = async () => { if (first) { first = false; entered.resolve(); await release.promise; } };
  const web = f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, nativeWeb: true })));
  await entered.promise;
  const reasoning = f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, effort: 'high' })));
  const selection = f.mutate(current => ({ ...current, selected: other }));
  const provider = f.mutate(current => ({ ...current, zenPolicy: 'accepted-policy' }));
  const embedding: NonNullable<ModelConfiguration['embedding']> = { model: 'openai/text-embedding-3-small', dimensions: 512, providers: ['openai'], generation: 'fixture-generation' };
  const memory = f.mutate(current => ({ ...current, embedding }));
  const local = { baseUrl: 'http://127.0.0.1:1234', model: 'already-loaded-fixture', contextLength: 8192, maxOutputTokens: 1024, images: false };
  const localSettings = f.mutate(current => ({ ...current, local, localModels: [local] }));
  assert.deepEqual(f.counts(), { reads: 1, writes: 1 });
  release.resolve(); await Promise.all([web, reasoning, selection, provider, memory, localSettings]);
  const result = f.state().configuration;
  assert.equal(result.routes.find(route => route.model === codex)?.nativeWeb, true);assert.equal(result.routes.find(route => route.model === codex)?.effort, 'high');
  assert.equal(result.selected, other);assert.equal(result.zenPolicy, 'accepted-policy');assert.deepEqual(result.embedding, embedding);assert.deepEqual(result.local, local);assert.deepEqual(result.localModels, [local]);
  assert.deepEqual(f.counts(), { reads: 6, writes: 6 });
});

test('a CAS conflict refreshes and reapplies the change without losing an external configuration edit', async () => {
  const f = fixture();let conflict = true;
  f.gates.beforeWrite = async () => { if (conflict) { conflict = false; f.external(current => ({ ...current, selected: other, zenPolicy: 'external-consent' })); } };
  await f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, nativeWeb: true })));
  assert.equal(f.state().configuration.selected, other);assert.equal(f.state().configuration.zenPolicy, 'external-consent');assert.equal(f.state().configuration.routes[0]!.nativeWeb, true);
  assert.deepEqual(f.counts(), { reads: 2, writes: 2 });
});

test('a route removed during a pending save is not recreated and the next queued edit still runs', async () => {
  const f = fixture();let remove = true;
  f.gates.beforeWrite = async () => { if (remove) { remove = false; f.external(current => ({ ...current, selected: other, routes: current.routes.filter(route => route.model !== codex) })); } };
  const web = f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, nativeWeb: true })));
  const next = f.mutate(current => ({ ...current, zenPolicy: 'still-saved' }));
  await assert.rejects(web, /no longer enabled/);await next;
  assert.equal(f.state().configuration.routes.some(route => route.model === codex), false);assert.equal(f.state().configuration.zenPolicy, 'still-saved');assert.deepEqual(f.counts(), { reads: 3, writes: 2 });
});

test('a failed save leaves its setting unchanged without poisoning later queued changes', async () => {
  const f = fixture();let fail = true;
  f.gates.beforeWrite = async () => { if (fail) { fail = false; throw new Error('Synthetic network failure'); } };
  const web = f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, nativeWeb: true })));
  const next = f.mutate(current => updateModelRoute(current, codex, route => ({ ...route, effort: 'low' })));
  await assert.rejects(web, /network failure/);await next;
  assert.equal(f.state().configuration.routes[0]!.nativeWeb, undefined);assert.equal(f.state().configuration.routes[0]!.effort, 'low');assert.deepEqual(f.counts(), { reads: 2, writes: 2 });
});

test('repeated conflicts have a finite retry limit and do not block the next owner change', async () => {
  const f = fixture();
  f.gates.beforeWrite = async () => { f.external(current => ({ ...current, zenPolicy: 'external-' + f.counts().writes })); };
  await assert.rejects(f.mutate(current => ({ ...current, zenPolicy: 'not-saved' })), /keep changing/);
  assert.deepEqual(f.counts(), { reads: 3, writes: 3 });
  f.gates.beforeWrite = async () => {};
  await f.mutate(current => ({ ...current, selected: other }));assert.equal(f.state().configuration.selected, other);assert.equal(f.state().configuration.zenPolicy, 'external-3');
});
