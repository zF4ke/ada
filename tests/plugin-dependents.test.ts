import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPluginDisable } from '../packages/plugins/src/dependents.ts';
import { resolvePlugins } from '../packages/plugins/src/resolution.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import type { PluginInstalled, PluginSelection } from '../packages/protocol/src/plugins.ts';

test('a confirmed dependency disable submits one valid selection including every transitive dependent', () => {
  const installed: PluginInstalled[] = ['base', 'editor', 'dashboard', 'unrelated'].map((name, index) => {
    const manifest = validateManifest({ format: 1, id: `example.${name}`, name, description: 'Dependency fixture.', version: '1.0.0', license: 'UNLICENSED', engines: { ada: '*', pluginApi: '^1.0.0' }, hosts: ['server'], dependencies: index === 1 ? { 'example.base': '*' } : index === 2 ? { 'example.editor': '*' } : {}, conflicts: [], after: [], grants: [], files: [], contributes: {} });
    const reference = { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) };
    return { reference, manifest, path: 'unused', receipt: { format: 1, package: reference, manifestDigest: reference.digest, origin: { kind: 'local', path: 'unused' }, acquiredAt: '2026-10-24T00:00:00Z' } };
  });
  const selected: PluginSelection[] = installed.map(item => ({ package: item.reference, enabled: true, grants: [], grantRevision: 1 }));
  assert.equal(resolvePlugins(selected, installed, '0.16.0').packages.length, 4);
  assert.throws(() => resolvePlugins(selected.map(item => item.package.id === 'example.base' ? { ...item, enabled: false } : item), installed, '0.16.0'), /requires enabled/);
  const proposed = planPluginDisable(selected, installed, 'example.base');
  assert.deepEqual(proposed.dependents, ['example.dashboard', 'example.editor']);
  assert.deepEqual(resolvePlugins(proposed.packages, installed, '0.16.0').packages.map(item => item.reference.id), ['example.unrelated']);
  assert.ok(selected.every(item => item.enabled), 'Review preparation does not change the active selection.');
});
