import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDataKey, forgetDataKey } from '../packages/security/src/data-key.ts';
import { readPluginData, writePluginData } from '../apps/server/src/plugins/protected-state.ts';
import { prepareDataProtection, activateDataProtection } from '../apps/server/src/security/data-protection.ts';

test('plugin state and owner-action payloads stay encrypted in a protected home and reject tampering', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-private-'));
  try {
    await createDataKey(directory);
    for (const namespace of ['plugins', 'desktop-plugins']) for (const category of ['state', 'owner-actions']) {
      const path = join(directory, namespace, category, 'fixture.json'), value = { revision: 1, result: 'private-plugin-owner-sentinel' };
      await writePluginData(path, value); const bytes = await readFile(path);
      assert.equal(bytes.subarray(0, 8).toString(), 'ADAFILE1'); assert.equal(bytes.includes(Buffer.from(value.result)), false); assert.deepEqual(await readPluginData(path), value);
      const changed = Buffer.from(bytes); changed[changed.length - 1]! ^= 1; await writeFile(path, changed); await assert.rejects(() => readPluginData(path));
    }
  } finally { forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});

test('encryption activation migrates existing private plugin payloads while code manifests remain readable', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-encryption-'));
  try {
    const paths: string[] = [];
    for (const namespace of ['plugins', 'desktop-plugins']) for (const category of ['state', 'owner-actions']) {
      const path = join(directory, namespace, category, 'fixture.json'); await mkdir(join(directory, namespace, category), { recursive: true }); await writeFile(path, JSON.stringify({ value: 'legacy-private-plugin-sentinel' })); paths.push(path);
    }
    const code = join(directory, 'plugins', 'manifest.json'); await writeFile(code, '{"code":true}');
    await prepareDataProtection(directory, 'plugin-test-master-password'); await activateDataProtection(directory);
    for (const path of paths) { assert.equal((await readFile(path)).includes(Buffer.from('legacy-private-plugin-sentinel')), false); assert.deepEqual(await readPluginData(path), { value: 'legacy-private-plugin-sentinel' }); }
    assert.equal((await readFile(code, 'utf8')), '{"code":true}');
  } finally { forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});
