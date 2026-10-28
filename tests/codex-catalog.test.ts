import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { adaCodexCatalog, prepareCodexCatalog, CodexCatalogError } from '../apps/server/src/codex/catalog.ts';

const model = (slug = 'fixture-sol') => ({ slug, default_reasoning_level: 'high', supported_reasoning_levels: [{ effort: 'low', description: 'Fast' }, { effort: 'high', description: 'Careful' }], context_window: 500000, max_context_window: 1000000, input_modalities: ['text', 'image'], base_instructions: 'Retain the exact model instructions.', model_messages: { instructions: 'Retain all nested metadata.' }, multi_agent_version: 'v2', tool_mode: 'code_mode_only', experimental_supported_tools: ['clock'], node_repl_disabled: false, supports_search_tool: true });

test('Codex catalog preserves every model and inference setting while removing native tool exposure', () => {
  const original = { models: [model(), model('fixture-astra')], identity: { privateAccountField: 'must-not-copy' } };
  const before = structuredClone(original), result = adaCodexCatalog(original, 'fixture-sol');
  assert.deepEqual(original, before);
  assert.deepEqual(result, { models: before.models.map(item => ({ ...item, tool_mode: 'direct', apply_patch_tool_type: null, experimental_supported_tools: [], node_repl_disabled: true, supports_search_tool: false })) });
  assert.deepEqual(adaCodexCatalog(original), result);
  assert.equal('identity' in result, false);
});

test('Codex catalog normalizes upstream tool modes without rejecting unrelated models', () => {
  for (const tool_mode of ['code_mode', 'future-executor', null]) {
    const original = { models: [model('fixture-sol'), { ...model('fixture-astra'), tool_mode }] };
    const before = structuredClone(original);
    const catalog = adaCodexCatalog(original, 'fixture-sol');
    assert.deepEqual(original, before);
    assert.equal(catalog.models.length, 2);
    for (const entry of catalog.models) {
      assert.equal(entry.tool_mode, 'direct');
      assert.deepEqual(entry.experimental_supported_tools, []);
      assert.equal(entry.node_repl_disabled, true);
      assert.equal(entry.supports_search_tool, false);
    }
  }
});

test('Codex catalog removes model patch capability independently of per-thread feature disables', () => {
  for (const apply_patch_tool_type of ['freeform', 'function', 'future-patch-tool', null]) {
    const original = { models: [{ ...model(), apply_patch_tool_type }] };
    const before = structuredClone(original);
    const entry = adaCodexCatalog(original).models[0]!;
    assert.equal(entry.apply_patch_tool_type, null);
    assert.deepEqual(original, before);
    assert.partialDeepStrictEqual(entry, {
      base_instructions: before.models[0]!.base_instructions,
      model_messages: before.models[0]!.model_messages,
      supported_reasoning_levels: before.models[0]!.supported_reasoning_levels,
    });
  }
});

test('Codex catalog rejects absent routes and malformed model metadata', () => {
  for (const value of [null, {}, { models: [] }, { models: [model(), model()] }, { models: [{ ...model(), context_window: 0 }] }, { models: [{ ...model(), supported_reasoning_levels: [] }] }, { models: [{ ...model(), input_modalities: null }] }, { models: [{ ...model(), tool_mode: 42 }] }, { models: [{ ...model(), tool_mode: '' }] }, { models: [{ ...model(), experimental_supported_tools: [1] }] }]) assert.throws(() => adaCodexCatalog(value), /refresh its model catalog/);
  assert.throws(() => adaCodexCatalog({ models: [model()] }, 'different-model'), /refresh its model catalog/);
});

test('public web catalog enables only its scoped search capability and binds the requested model', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex catalog '));
  const source = join(directory, 'models_cache.json');
  const selected = model(), unrelated = model('unrelated');
  try {
    await writeFile(source, JSON.stringify({ fetched_at: 'first', models: [selected, unrelated] }));
    const prepared = await prepareCodexCatalog(join(directory, 'workspace'), selected.slug, { codexHome: directory, scope: 'public-web' });
    try {
      const scoped = JSON.parse(await readFile(prepared.path, 'utf8'));
      assert.equal(scoped.models[0].supports_search_tool, true); assert.equal(scoped.models[0].tool_mode, 'direct');
      assert.equal(scoped.models[0].apply_patch_tool_type, null); assert.deepEqual(scoped.models[0].experimental_supported_tools, []);
      assert.equal(adaCodexCatalog({ models: [selected] }).models[0]!.supports_search_tool, false);
      assert.match(prepared.identity, /^[a-f0-9]{64}$/); assert.equal(await prepared.current(), true);
      await writeFile(source, JSON.stringify({ fetched_at: 'later', models: [selected, { ...unrelated, base_instructions: 'Changed unrelated instructions.' }] }));
      assert.equal(await prepared.current(), true);
      await writeFile(source, JSON.stringify({ models: [{ ...selected, base_instructions: 'Changed selected instructions.' }, unrelated] }));
      assert.equal(await prepared.current(), false);
    } finally { await prepared.cleanup(); }
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Codex catalog '));
    await rm(directory, { recursive: true, force: true });
  }
});

test('Codex catalog reads a custom owner home without changing it and cleans only its own temporary files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex catalog '));
  try {
    const source = join(directory, 'models_cache.json'), original = JSON.stringify({ models: [model()] });
    await writeFile(source, original);
    const cwd = join(directory, 'workspace');
    const first = await prepareCodexCatalog(cwd, 'fixture-sol', { codexHome: directory });
    const second = await prepareCodexCatalog(cwd, undefined, { codexHome: directory });
    assert.notEqual(first.path, second.path);
    assert.deepEqual(JSON.parse(await readFile(first.path, 'utf8')), adaCodexCatalog(JSON.parse(original)));
    assert.equal(await readFile(source, 'utf8'), original);
    await first.cleanup(); await first.cleanup();
    assert.equal((await readdir(cwd)).length, 1);
    await second.cleanup(); assert.deepEqual(await readdir(cwd), []);
    await writeFile(source, '{');
    await assert.rejects(prepareCodexCatalog(cwd, undefined, { codexHome: directory }), error => error instanceof CodexCatalogError && error.reason === 'incompatible');
    assert.deepEqual(await readdir(cwd), []);
    await assert.rejects(prepareCodexCatalog(cwd, undefined, { codexHome: join(directory, 'missing') }), error => error instanceof CodexCatalogError && error.reason === 'missing');
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Codex catalog '));
    await rm(directory, { recursive: true, force: true });
  }
});
