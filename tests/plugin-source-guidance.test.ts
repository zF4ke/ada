import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildIdentity } from '../apps/server/src/build-identity.ts';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';

test('ordinary provider packages inventory exact canonical prompts without duplicated source guidance files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ada-plugin-canonical-guidance-'));
  try {
    for (const [name, prompt] of [['google-calendar', 'google.md'], ['discord', 'discord.md']]) {
      await assert.rejects(() => lstat(resolve('apps/server/src/plugins/builtin', name!, 'guidance.md')), { code: 'ENOENT' });
      const output = join(root, name!);
      await promisify(execFile)(process.execPath, [resolve('scripts/compile-plugin-source.mjs'), process.cwd(), name!, output, JSON.stringify(buildIdentity)], { windowsHide: true, maxBuffer: 8_000_000 });
      const contents = await new PluginPackages(join(root, 'data')).inspectFolder(output);
      assert.deepEqual(contents.files.get('guidance.md'), await readFile(resolve('resources/prompts/integrations', prompt!)));
      assert.ok(!contents.files.has('source/guidance.md'));
      assert.ok(contents.manifest.files.some(file => file.path === 'guidance.md'));
    }
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
