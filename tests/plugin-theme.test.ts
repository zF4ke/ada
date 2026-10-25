import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ThemeService } from '../apps/desktop/src/theme-service.ts';
import { validateTheme } from '../packages/protocol/src/theme.ts';
import type { PluginInstalled } from '../packages/protocol/src/plugins.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import { createDataKey, forgetDataKey } from '../packages/security/src/data-key.ts';

async function packageFixture(name: string): Promise<PluginInstalled> {
  const manifest = validateManifest(JSON.parse(await readFile(`apps/server/src/plugins/builtin/theme-${name}/ada-plugin.json`, 'utf8')));
  const reference = { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) };
  return { reference, manifest, path: 'unused-data-only-palette', receipt: { format: 1, package: reference, manifestDigest: reference.digest, origin: { kind: 'bundled', release: '0'.repeat(64) }, acquiredAt: '2026-10-24T00:00:00Z' } };
}
async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada plugin palette '));
  try { await run(directory); }
  finally { forgetDataKey(directory); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('palette data rejects code, remote artwork and changes outside the declared color tokens', async () => {
  const item = await packageFixture('orchid'), theme = item.manifest.contributes.themes![0]!;
  assert.equal(validateTheme(theme).name, 'Orchid');
  const invalid: Record<string, string>[] = [{ '--text-body': 'url(https://example.invalid/track)' }, { '--text-body': '#fff; color:red' }, { '--font-ui': '#ffffff' }];
  for (const tokens of invalid) {
    assert.throws(() => validateTheme({ ...theme, tokens }), /palette|token/);
  }
  assert.throws(() => validateTheme({ ...theme, assets: ['remote.svg'] }), /artwork/);
});

test('a local theme persists without a server and package removal and restoration preserve the choice', async () => fixture(async directory => {
  const item = await packageFixture('orchid'); let available = true;
  const installed = async () => available ? [item] : [];
  const service = new ThemeService(directory, installed), selection = { package: item.reference, themeId: 'orchid' };
  assert.equal((await service.select(selection)).theme?.name, 'Orchid');
  const reopened = new ThemeService(directory, installed); await reopened.initialize();
  assert.deepEqual(reopened.current().selection, selection);
  available = false; await reopened.refresh();
  assert.equal(reopened.current().theme, null); assert.deepEqual(reopened.current().selection, selection); assert.ok(reopened.current().error);
  available = true; await reopened.refresh();
  assert.equal(reopened.current().theme?.name, 'Orchid'); assert.equal(reopened.current().error, undefined);
  await assert.rejects(reopened.select({ ...selection, package: { ...item.reference, digest: 'a'.repeat(64) } }), /unavailable/);
  assert.deepEqual(reopened.current().selection, selection);
}));

test('theme selection serializes writes and failed loading preserves the original preference file', async () => fixture(async directory => {
  const orchid = await packageFixture('orchid'), paper = await packageFixture('paper');
  const service = new ThemeService(directory, async () => [orchid, paper]);
  await Promise.all([service.select({ package: orchid.reference, themeId: 'orchid' }), service.select({ package: paper.reference, themeId: 'paper' })]);
  assert.equal(service.current().theme?.name, 'Paper');
  const path = join(directory, 'desktop', 'theme.json'); await writeFile(path, '{retained broken preference');
  const before = await readFile(path), reopened = new ThemeService(directory, async () => [orchid, paper]);
  await reopened.initialize();
  assert.equal(reopened.current().theme, null); assert.ok(reopened.current().error); assert.deepEqual(await readFile(path), before);
}));

test('an explicit package update keeps the chosen palette on the new exact package', async () => fixture(async directory => {
  const orchid = await packageFixture('orchid');
  const next = structuredClone(orchid); next.manifest.version = '9.0.0';
  next.reference = { ...orchid.reference, version: '9.0.0', digest: digest(canonical(next.manifest)) };
  const service = new ThemeService(directory, async () => [orchid, next]);
  await service.select({ package: orchid.reference, themeId: 'orchid' });
  await service.replacePackage(orchid.reference, next.reference);
  assert.deepEqual(service.current().selection, { package: next.reference, themeId: 'orchid' });
  const reopened = new ThemeService(directory, async () => [orchid, next]); await reopened.initialize();
  assert.deepEqual(reopened.current().selection, service.current().selection);
}));

test('a queued theme update preserves a newer owner choice and a missing palette preserves old bytes', async () => fixture(async directory => {
  const orchid = await packageFixture('orchid'), paper = await packageFixture('paper');
  const next = structuredClone(orchid); next.manifest.version = '9.0.0'; next.manifest.contributes.themes = [];
  next.reference = { ...orchid.reference, version: '9.0.0', digest: digest(canonical(next.manifest)) };
  const service = new ThemeService(directory, async () => [orchid, paper, next]);
  await service.select({ package: orchid.reference, themeId: 'orchid' });
  const before = await readFile(join(directory, 'desktop/theme.json'));
  await assert.rejects(service.replacePackage(orchid.reference, next.reference), /unavailable/);
  assert.deepEqual(await readFile(join(directory, 'desktop/theme.json')), before);
  await Promise.all([service.select({ package: paper.reference, themeId: 'paper' }), service.replacePackage(orchid.reference, next.reference)]);
  assert.equal(service.current().theme?.name, 'Paper');
}));

test('encrypted homes keep local theme preferences inside protected storage', { skip: process.platform !== 'win32' }, async () => fixture(async directory => {
  await mkdir(join(directory, 'desktop'), { recursive: true });
  const key = await createDataKey(directory); key.fill(0);
  const item = await packageFixture('orchid'), service = new ThemeService(directory, async () => [item]);
  await service.select({ package: item.reference, themeId: 'orchid' });
  const bytes = await readFile(join(directory, 'desktop', 'theme.json'));
  assert.equal(bytes.includes(Buffer.from('ada.theme-orchid')), false);
  const reopened = new ThemeService(directory, async () => [item]); await reopened.initialize();
  assert.equal(reopened.current().theme?.name, 'Orchid');
}));
