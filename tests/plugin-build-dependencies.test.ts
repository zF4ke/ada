import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { reuseBuildDependencies } from '../apps/server/src/self-change/build-dependencies.ts';
import { pluginBuildEvaluator, pluginBuildEvaluatorFor } from '../apps/server/src/self-change/plugin-build.ts';

const signal = new AbortController().signal;
async function file(root: string, path: string, text: string) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); }
async function fixture(run: (directory: string, repository: string, candidate: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada cached build ')), repository = join(directory, 'repository'), candidate = join(directory, 'candidate');
  try {
    const root = JSON.stringify({ name: 'cache-fixture', workspaces: ['apps/*'] }), workspace = JSON.stringify({ name: '@fixture/server', main: 'index.cjs', dependencies: { 'workspace-only': '1.0.0' } });
    const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': { workspaces: ['apps/*'] }, 'apps/server': { name: '@fixture/server' }, 'node_modules/@fixture/server': { resolved: 'apps/server', link: true } } });
    for (const rootPath of [repository, candidate]) {
      await file(rootPath, 'package.json', root); await file(rootPath, 'package-lock.json', lock); await file(rootPath, 'apps/server/package.json', workspace);
    }
    await file(repository, 'apps/server/index.cjs', "module.exports = { source: 'cached source', nested: require('workspace-only') };");
    await file(candidate, 'apps/server/index.cjs', "module.exports = { source: 'candidate source', nested: require('workspace-only') };");
    await file(repository, 'apps/server/node_modules/workspace-only/package.json', '{"name":"workspace-only","main":"index.cjs"}');
    await file(repository, 'apps/server/node_modules/workspace-only/index.cjs', "module.exports = 'cached nested dependency';");
    await mkdir(join(repository, 'node_modules/@fixture'), { recursive: true });
    await symlink(join(repository, 'apps/server'), join(repository, 'node_modules/@fixture/server'), 'junction');
    await run(directory, repository, candidate);
  } finally { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('build cache retains workspace-local dependencies and links imports to candidate source', async () => fixture(async (_directory, repository, candidate) => {
  assert.equal(await reuseBuildDependencies(repository, candidate, signal), true);
  assert.deepEqual(createRequire(join(candidate, 'package.json'))('@fixture/server'), { source: 'candidate source', nested: 'cached nested dependency' });
  assert.equal(await readFile(join(candidate, 'apps/server/node_modules/workspace-only/index.cjs'), 'utf8'), "module.exports = 'cached nested dependency';");
  assert.ok((await lstat(join(candidate, 'node_modules/@fixture/server'))).isSymbolicLink());
}));

test('build cache accepts Git line-ending normalization of identical manifests', async () => fixture(async (_directory, repository, candidate) => {
  for (const path of ['package-lock.json', 'package.json', 'apps/server/package.json']) {
    const text = JSON.stringify(JSON.parse(await readFile(join(repository, path), 'utf8')), null, 2) + '\n';
    await file(repository, path, text.replaceAll('\n', '\r\n')); await file(candidate, path, text);
  }
  assert.equal(await reuseBuildDependencies(repository, candidate, signal), true);
  assert.deepEqual(createRequire(join(candidate, 'package.json'))('@fixture/server'), { source: 'candidate source', nested: 'cached nested dependency' });
}));

for (const path of ['package-lock.json', 'package.json', 'apps/server/package.json']) test(`build cache declines changed ${path} before copying modules`, async () => fixture(async (_directory, repository, candidate) => {
  await file(candidate, path, '{"name":"@fixture/server","dependencies":{"different":"1.0.0"}}');
  assert.equal(await reuseBuildDependencies(repository, candidate, signal), false);
  await assert.rejects(lstat(join(candidate, 'node_modules')), { code: 'ENOENT' });
}));

test('build cache rejects a locked workspace path outside the source tree', async () => fixture(async (_directory, repository, candidate) => {
  const lock = JSON.stringify({ packages: { 'node_modules/@fixture/server': { resolved: '../outside', link: true } } });
  for (const root of [repository, candidate]) await file(root, 'package-lock.json', lock);
  await assert.rejects(reuseBuildDependencies(repository, candidate, signal), /outside|escape|unsafe/i);
}));

test('build cache rejects a dependency link outside the source tree', async () => fixture(async (directory, repository, candidate) => {
  await file(directory, 'outside/private.cjs', 'Private fixture canary.');
  await symlink(join(directory, 'outside'), join(repository, 'node_modules/unsafe'), 'junction');
  await assert.rejects(reuseBuildDependencies(repository, candidate, signal), /outside|escape|unsafe/i);
  await assert.rejects(readFile(join(candidate, 'node_modules/unsafe/private.cjs')), { code: 'ENOENT' });
}));

test('build cache rejects a candidate workspace redirected outside its tree', async () => fixture(async (directory, repository, candidate) => {
  const workspace = join(candidate, 'apps/server');
  await file(directory, 'outside/package.json', await readFile(join(workspace, 'package.json'), 'utf8'));
  assert.equal(dirname(resolve(workspace)), resolve(candidate, 'apps'));
  await rm(workspace, { recursive: true });
  await symlink(join(directory, 'outside'), workspace, 'junction');
  await assert.rejects(reuseBuildDependencies(repository, candidate, signal), /outside|escape|unsafe/i);
  await assert.rejects(lstat(join(candidate, 'node_modules')), { code: 'ENOENT' });
}));

for (const failure of ['types', 'tests'] as const) test(`plugin evaluator retains ${failure} stdout diagnostics and the failing exit`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada build evaluator '));
  try {
    await file(directory, 'evaluator.mjs', pluginBuildEvaluator);
    await file(directory, 'node_modules/typescript/bin/tsc', failure === 'types' ? "process.stdout.write('types fixture failed'); process.stderr.write('  '); process.exit(2);" : 'process.exit(0);');
    await file(directory, 'scripts/build.mjs', "import fs from 'node:fs'; for (const side of ['server', 'desktop']) { fs.mkdirSync('dist/' + side, { recursive: true }); fs.writeFileSync('dist/' + side + '/' + (side === 'server' ? 'runtime.json' : 'desktop.json'), JSON.stringify({ protocol: 1, build: { sourceHash: 'fixture' } })); }");
    await file(directory, 'dist/tests/failure.test.cjs', "require('node:test').test('tests stdout fixture', () => { throw Error('tests fixture failed'); });");
    const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT;
    const child = execFile(process.execPath, [join(directory, 'evaluator.mjs')], { cwd: directory, windowsHide: true, maxBuffer: 1_000_000, env: environment });
    child.stdin!.end('{}');
    const output = await new Promise<string>((resolve, reject) => { let stdout = ''; child.stdout!.setEncoding('utf8'); child.stdout!.on('data', chunk => { stdout += chunk; }); child.once('error', reject); child.once('exit', code => code === 0 ? resolve(stdout) : reject(new Error('Evaluator exited ' + code))); });
    const result = JSON.parse(output), check = result.checks.find((item: { id: string }) => item.id === failure);
    assert.equal(check.passed, false); assert.match(check.detail, new RegExp(failure + ' fixture failed')); assert.notEqual(check.detail, 'Passed.');
  } finally { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true }); }
});


for (const mode of ['compatibility', 'core', 'patch'] as const) test(`plugin evaluation scopes ${mode} checks without silently skipping required coverage`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada evaluation scope '));
  try {
    await file(directory, 'evaluator.mjs', pluginBuildEvaluatorFor(mode === 'core'));
    await file(directory, 'node_modules/typescript/bin/tsc', 'process.exit(0);');
    await file(directory, 'scripts/build.mjs', "import fs from 'node:fs'; for (const side of ['server','desktop']) { fs.mkdirSync('dist/'+side,{recursive:true}); fs.writeFileSync('dist/'+side+'/'+(side==='server'?'runtime.json':'desktop.json'),JSON.stringify({protocol:1,build:{sourceHash:'fixture'}})); }");
    await file(directory, 'resources/plugin-composition.json', JSON.stringify({ patches: mode === 'patch' ? [{}] : [] }));
    for (const name of ['plugin-core','plugin-runtime','plugin-state-contract','plugin-worker','plugin-example','plugin-source-guidance','builtin-plugins']) await file(directory, `dist/tests/${name}.test.cjs`, "require('node:test').test('compatibility fixture',()=>{});");
    await file(directory, 'dist/tests/unrelated.test.cjs', "require('node:test').test('full regression sentinel',()=>{throw Error('full regression was selected');});");
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const child = execFile(process.execPath, [join(directory, 'evaluator.mjs')], { cwd: directory, env, windowsHide: true, maxBuffer: 1_000_000 }); child.stdin!.end('{}');
    const output = await new Promise<string>((resolveResult, reject) => { let text = ''; child.stdout!.on('data', value => text += value); child.once('error', reject); child.once('exit', code => code === 0 ? resolveResult(text) : reject(Error('Evaluator exit '+code))); });
    const result = JSON.parse(output);
    assert.equal(result.checks.find((item: { id: string }) => item.id === 'tests').passed, mode === 'compatibility');
    assert.equal(result.artifacts.find((item: { name: string }) => item.name === 'test-scope').value, mode === 'compatibility' ? 'plugin compatibility' : 'full regression');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
