import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { desktopPluginReleaseDigest } from '../apps/desktop/src/plugin-release.ts';

test('client-only replacement uses installed code while the server retains an adopted runtime and engine', () => {
  const home = resolve('tmp/retained-server-fixture'), installedHash = 'c'.repeat(64);
  const runtime = { id: '11111111-1111-4111-a111-111111111111', hash: 'a'.repeat(64) }, engine = { id: '22222222-2222-4222-a222-222222222222', hash: 'b'.repeat(64) };
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'app/resources/app'), installedHash, runtime, engine), installedHash);
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'app/resources/manager'), installedHash, runtime, engine), installedHash);
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'runtime-releases', runtime.id, 'desktop'), installedHash, runtime, engine), runtime.hash);
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'engine-releases', engine.id, 'package/resources/app'), installedHash, runtime, engine), engine.hash);
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'engine-releases', engine.id, 'package/resources/manager'), installedHash, runtime, engine), engine.hash);
  assert.equal(desktopPluginReleaseDigest(home, join(home, 'engine-releases/not-selected/package/resources/app'), installedHash, runtime, engine), installedHash);
});
