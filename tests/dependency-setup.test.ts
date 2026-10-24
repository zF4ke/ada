import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const installer = pathToFileURL(resolve('scripts/install-dependencies.mjs')).href;
const setup = () => import(installer);
async function fixture() { return mkdtemp(join(tmpdir(), 'ada-dependency-test-')); }
async function file(root: string, path: string, contents: string) {
  const target = join(root, path); await mkdir(dirname(target), { recursive: true }); await writeFile(target, contents);
}
async function dependency(root: string, name: string, version: string, scripts?: Record<string, string>, packageName = name) {
  await file(root, `node_modules/${name}/package.json`, JSON.stringify({ name: packageName, version, scripts }));
}

test('dependency setup skips only the locked encrypted SQLite implicit rebuild and retains custom lifecycles', async () => {
  const root = await fixture();
  try {
    await dependency(root, 'better-sqlite3', '13.0.3', undefined, 'better-sqlite3-multiple-ciphers');
    await file(root, 'node_modules/better-sqlite3/binding.gyp', '{}');
    await file(root, `node_modules/better-sqlite3/prebuilds/${process.platform}-${process.arch}.node`, 'fixture');
    await dependency(root, 'custom-install', '1.0.0', { postinstall: 'node setup.js' });
    await dependency(root, 'future-native', '2.0.0'); await file(root, 'node_modules/future-native/binding.gyp', '{}');
    const { dependencyLifecyclePlan } = await setup();
    assert.deepEqual((await dependencyLifecyclePlan(root)).sort(), ['custom-install@1.0.0', 'future-native@2.0.0']);
    await dependency(root, 'better-sqlite3', '13.0.3', { postinstall: 'node custom.js' }, 'better-sqlite3-multiple-ciphers');
    assert.ok((await dependencyLifecyclePlan(root)).includes('better-sqlite3-multiple-ciphers@13.0.3'), 'Explicit future hooks must not be dropped.');
    await dependency(root, 'better-sqlite3', '14.0.0', undefined, 'better-sqlite3-multiple-ciphers');
    assert.ok((await dependencyLifecyclePlan(root)).includes('better-sqlite3-multiple-ciphers@14.0.0'), 'A new native version needs its normal installation.');
    await dependency(root, 'better-sqlite3', '13.0.3');
    assert.ok((await dependencyLifecyclePlan(root)).includes('better-sqlite3@13.0.3'), 'The stock package must not inherit the encrypted fork\'s prebuild exception from its alias or version.');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('dependency reuse identity changes with lockfile and workspace installation inputs', async () => {
  const root = await fixture();
  try {
    for (const path of ['package-lock.json', 'package.json', 'apps/desktop/package.json', 'apps/server/package.json', 'packages/protocol/package.json', 'packages/security/package.json', 'packages/plugins/package.json']) await file(root, path, '{}');
    const { dependencyIdentity } = await setup(), initial = await dependencyIdentity(root);
    await file(root, 'package-lock.json', '{"version":2}');
    const changedLock = await dependencyIdentity(root); assert.notEqual(changedLock.sourceHash, initial.sourceHash);
    await file(root, 'apps/server/package.json', '{"postinstall":"node setup.js"}');
    const changedServer = await dependencyIdentity(root); assert.notEqual(changedServer.sourceHash, changedLock.sourceHash);
    await file(root, 'packages/security/package.json', '{"dependencies":{"fixture-dependency":"1.0.0"}}');
    const changedSecurity = await dependencyIdentity(root);
    assert.notEqual(changedSecurity.sourceHash, changedServer.sourceHash, 'Changing the security workspace must invalidate dependency reuse.');
    await file(root, 'packages/plugins/package.json', '{"dependencies":{"fixture-plugin-dependency":"1.0.0"}}');
    assert.notEqual((await dependencyIdentity(root)).sourceHash, changedSecurity.sourceHash, 'Changing the plugins workspace must invalidate dependency reuse.');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('managed dependency setup executes root lifecycle stages once with npm standard script environment', async () => {
  const root = await fixture();
  try {
    const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    const { runRootLifecycles } = await setup();
    await file(root, 'package.json', JSON.stringify({ name: 'ada-fixture', scripts: Object.fromEntries(['preinstall', 'install', 'postinstall', 'prepare', 'postprepare'].map(event => [event, 'node record.cjs'])) }));
    await file(root, 'record.cjs', "require('node:fs').appendFileSync('events.txt', process.env.npm_lifecycle_event + '\\n');");
    await runRootLifecycles(root, npm);
    assert.deepEqual((await readFile(join(root, 'events.txt'), 'utf8')).trim().split('\n'), ['preinstall', 'install', 'postinstall', 'prepare', 'postprepare']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('dependency setup runs a new package install hook after the scoped script-free installation', async () => {
  const root = await fixture();
  try {
    const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), run = promisify(execFile);
    await file(root, 'package.json', JSON.stringify({ name: 'ada-fixture', dependencies: { 'custom-setup': 'file:custom-setup' } }));
    await file(root, 'custom-setup/package.json', JSON.stringify({ name: 'custom-setup', version: '1.0.0', scripts: { postinstall: 'node setup.cjs' } }));
    await file(root, 'custom-setup/setup.cjs', "require('node:fs').writeFileSync('installed.txt', process.env.npm_lifecycle_event);");
    await run(process.execPath, [npm, 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, windowsHide: true });
    await run(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: root, windowsHide: true });
    await assert.rejects(readFile(join(root, 'custom-setup/installed.txt')));
    const { runDependencyLifecycles } = await setup(); await runDependencyLifecycles(root, npm);
    assert.equal(await readFile(join(root, 'custom-setup/installed.txt'), 'utf8'), 'postinstall');
    const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    assert.equal(metadata.allowScripts, undefined, 'Setup must not persist a global or project script override.');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('dependency verification exercises SQLite, vector extension, canvas, compiler and Electron binaries', async () => {
  const { validateDependencies } = await setup(), result = await validateDependencies(resolve('.'));
  assert.equal(result.sqlitePackage, '13.0.3'); assert.equal(result.canvas, true);
  assert.ok(result.vector); assert.ok(result.esbuild); assert.ok(result.electron);
  assert.ok(result.nativeHashes.length >= 3);
});
