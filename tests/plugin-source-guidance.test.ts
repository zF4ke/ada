import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, mkdir, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';

const compile = (source: string, output: string) => promisify(execFile)(process.execPath, [resolve('scripts/compile-plugin-source.mjs'), source, output], { windowsHide: true, maxBuffer: 8_000_000 });

test('integration packages rebuild from their own source and own their guidance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ada-independent-source-'));
  try {
    for (const name of ['google-calendar', 'discord']) {
      const source = resolve('resources/bundled-plugins', name, 'source'), output = join(root, name);
      await compile(source, output);
      const contents = await new PluginPackages(join(root, 'data')).inspectFolder(output);
      const moved = join(root, 'different-checkout', name), repeated = join(root, 'repeated', name);
      await cp(source, moved, { recursive: true });
      await compile(moved, repeated);
      assert.deepEqual((await new PluginPackages(join(root, 'data')).inspectFolder(repeated)).manifest, contents.manifest, 'Package identity must not depend on its checkout path.');
      assert.deepEqual(contents.files.get('source/guidance.md'), await readFile(join(source, 'guidance.md')));
      assert.ok(!contents.files.has('guidance.md'));
      assert.equal(contents.manifest.contributes.guidance![0]!.path, 'source/guidance.md');
      for (const path of ['server/module.ts', 'server/client.ts', 'desktop/index.tsx', 'desktop/settings.tsx']) assert.doesNotMatch(await readFile(join(source, path), 'utf8'), /apps\/(?:server|desktop)|packages\/protocol|renderer\/design-system/);
      await assert.rejects(compile(source, output), /fresh output folder/);
    }
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('an unregistered integration compiles and installs its own account settings and guidance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ada-new-integration-'));
  try {
    const source = join(root, 'source'); await mkdir(source);
    await writeFile(join(source, 'build.json'), JSON.stringify({ format: 1, server: 'module.ts' }));
    await writeFile(join(source, 'module.ts'), "import { success } from '@ada/plugin-sdk/server'; export default { handlers: { state: async () => success({ connected: false }) } };\n");
    await writeFile(join(source, 'guide.md'), 'This integration owns its workflow.');
    const manifest = { format: 1, id: 'example.unregistered', version: '1.0.0', name: 'Unregistered account', description: 'Independent integration fixture.', license: 'MIT', hosts: ['server'], engines: { ada: '*', pluginApi: '^1.0.0' }, entries: { server: 'server.mjs' }, dependencies: {}, conflicts: [], after: [], grants: [], files: [], contributes: { actions: [{ id: 'state', handler: 'state', purpose: 'state', effect: 'read', grants: [], input: { type: 'object' } }], settings: [{ id: 'account', title: 'Account', stateAction: 'state', fields: [] }], guidance: [{ id: 'usage', description: 'Account workflow', path: 'source/guide.md', tools: [] }] } };
    await writeFile(join(source, 'ada-plugin.template.json'), JSON.stringify(manifest));
    const output = join(root, 'package'); await compile(source, output);
    const installed = await new PluginPackages(join(root, 'home')).acquire({ kind: 'local', path: output }, new AbortController().signal);
    assert.equal(installed.reference.id, 'example.unregistered');
    assert.equal(installed.manifest.contributes.settings![0]!.title, 'Account');
    const module = await import(pathToFileURL(join(installed.path, 'server.mjs')).href);
    assert.equal((await module.default.handlers.state()).value.connected, false);
    assert.equal(await readFile(join(installed.path, 'source/guide.md'), 'utf8'), 'This integration owns its workflow.');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
