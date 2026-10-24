import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { access, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const receiptName = '.ada-dependency-setup.json';
const lifecycle = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
const exists = path => access(path).then(() => true, () => false);

async function installedPackages(repository) {
  const packages = [], visited = new Set();
  const visit = async directory => {
    if (!await exists(directory)) return;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const folder = join(directory, entry.name);
      if (entry.name.startsWith('@')) { await visit(folder); continue; }
      const actual = await realpath(folder).catch(() => null);
      if (!actual || visited.has(actual) || !await exists(join(actual, 'package.json'))) continue;
      visited.add(actual);
      const metadata = JSON.parse(await readFile(join(actual, 'package.json'), 'utf8'));
      packages.push({ folder: actual, metadata }); await visit(join(actual, 'node_modules'));
    }
  };
  await visit(join(repository, 'node_modules')); return packages;
}

export async function dependencyIdentity(repository) {
  const source = createHash('sha256');
  for (const path of ['package-lock.json', 'package.json', 'apps/desktop/package.json', 'apps/server/package.json', 'packages/protocol/package.json', 'packages/security/package.json', 'packages/plugins/package.json']) {
    source.update(path).update('\0').update(await readFile(join(repository, path)));
  }
  source.update(await readFile(fileURLToPath(import.meta.url)));
  return { version: 1, sourceHash: source.digest('hex'), node: process.version, platform: process.platform, arch: process.arch };
}

export async function validateDependencies(repository) {
  const root = await realpath(join(repository, 'node_modules')), require = createRequire(join(repository, 'package.json'));
  const local = async (name, path = require.resolve(name)) => {
    const actual = await realpath(path), inside = relative(root, actual);
    assert.ok(inside && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside), `${name} resolved outside this worktree's dependencies.`);
    return actual;
  };
  for (const name of ['better-sqlite3', 'sqlite-vec', '@napi-rs/canvas', 'esbuild', 'electron']) await local(name);
  const sqlitePath = join(root, 'better-sqlite3'), sqliteMetadata = JSON.parse(await readFile(join(sqlitePath, 'package.json'), 'utf8'));
  assert.equal(sqliteMetadata.name, 'better-sqlite3-multiple-ciphers', 'Install the locked encrypted SQLite binding.');
  const prebuild = join(sqlitePath, 'prebuilds', `${process.platform}-${process.arch}.node`);
  if (sqliteMetadata.version === '13.0.3') assert.ok(await exists(prebuild), 'The locked better-sqlite3 package is missing its official platform prebuild.');
  const Database = require('better-sqlite3'), database = new Database(':memory:');
  assert.equal(typeof Database.prototype.key, 'function', 'The SQLite binding has no encryption support.');
  let sqlite, vector;
  try {
    assert.equal(database.prepare('SELECT 19 + 23 AS result').get().result, 42);
    sqlite = database.prepare('SELECT sqlite_version() AS version').get().version;
    const vec = require('sqlite-vec'); await local('sqlite-vec binary', vec.getLoadablePath()); vec.load(database);
    vector = database.prepare('SELECT vec_version() AS version').get().version;
    assert.ok(vector);
    assert.equal(database.prepare("SELECT vec_length(vec_f32('[1,2,3]')) AS dimensions").get().dimensions, 3);
  } finally { database.close(); }
  const canvas = require('@napi-rs/canvas').createCanvas(2, 2);
  canvas.getContext('2d').fillRect(0, 0, 2, 2);
  assert.equal(canvas.toBuffer('image/png').subarray(1, 4).toString(), 'PNG');
  const esbuild = require('esbuild'); assert.match(esbuild.transformSync('export const value: number = 42;', { loader: 'ts' }).code, /value = 42/);
  const electron = await local('Electron executable', require('electron'));
  const electronMetadata = JSON.parse(await readFile(join(root, 'electron/package.json'), 'utf8'));
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const version = await execute(electron, ['--version'], { cwd: repository, env: environment, windowsHide: true });
  assert.equal(version.stdout.trim(), `v${electronMetadata.version}`);
  const nativeFiles = [prebuild, require('sqlite-vec').getLoadablePath(), electron];
  if (process.platform === 'win32') {
    nativeFiles.push(await local('Canvas native binding', require.resolve(`@napi-rs/canvas-win32-${process.arch}-msvc`)));
    nativeFiles.push(await local('Esbuild executable', join(root, '@esbuild', `win32-${process.arch}`, 'esbuild.exe')));
  }
  const nativeHashes = [];
  for (const path of nativeFiles) if (await exists(path)) nativeHashes.push({ path: relative(root, path).replaceAll('\\', '/'), hash: digest(await readFile(path)) });
  return { sqlitePackage: sqliteMetadata.version, sqlite, vector, canvas: true, esbuild: esbuild.version, electron: electronMetadata.version, nativeHashes };
}

export async function dependencyLifecyclePlan(repository) {
  const rebuild = new Set();
  for (const { folder, metadata } of await installedPackages(repository)) {
    const scripts = metadata.scripts ?? {};
    if (metadata.name === 'better-sqlite3-multiple-ciphers' && metadata.version === '13.0.3' && !lifecycle.some(name => typeof scripts[name] === 'string')) {
      assert.ok(await exists(join(folder, 'prebuilds', `${process.platform}-${process.arch}.node`)), 'The locked SQLite package is missing its official prebuild.');
      continue;
    }
    if (lifecycle.some(name => typeof scripts[name] === 'string') || metadata.gypfile !== false && await exists(join(folder, 'binding.gyp'))) rebuild.add(`${metadata.name}@${metadata.version}`);
  }
  return [...rebuild];
}

export async function runRootLifecycles(repository, npm) {
  const npmRequire = createRequire(npm), runScript = npmRequire('@npmcli/run-script');
  const metadata = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
  for (const event of lifecycle) if (typeof metadata.scripts?.[event] === 'string') {
    await runScript({ event, path: repository, pkg: metadata, stdio: 'inherit', env: process.env });
  }
}

async function npmCommand(repository, npm, args) {
  const child = spawn(process.execPath, [npm, ...args], { cwd: repository, env: process.env, windowsHide: true, stdio: 'inherit' });
  const code = await new Promise((accept, reject) => { child.once('error', reject); child.once('close', accept); });
  assert.equal(code, 0, `Dependency setup failed: npm ${args.join(' ')}.`);
}

export async function runDependencyLifecycles(repository, npm) {
  const specifications = await dependencyLifecyclePlan(repository);
  for (let offset = 0; offset < specifications.length; offset += 40) {
    await npmCommand(repository, npm, ['rebuild', '--ignore-scripts=false', ...specifications.slice(offset, offset + 40)]);
  }
}

export async function installDependencies(repository = process.cwd(), { reuse = false, npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') } = {}) {
  repository = await realpath(repository);
  const identity = await dependencyIdentity(repository), receiptPath = join(repository, 'node_modules', receiptName);
  const previous = await readFile(receiptPath, 'utf8').then(value => { try { return JSON.parse(value); } catch { return null; } }, () => null);
  if (reuse && Array.isArray(previous?.validation?.nativeHashes) && Object.entries(identity).every(([key, value]) => previous[key] === value)) {
    for (const file of previous.validation.nativeHashes) {
      const path = resolve(repository, 'node_modules', file.path), inside = relative(join(repository, 'node_modules'), path);
      assert.ok(inside && !inside.startsWith('..') && !isAbsolute(inside));
      assert.equal(digest(await readFile(path)), file.hash, 'A cached native dependency changed. Install locked dependencies again.');
    }
    const validation = await validateDependencies(repository);
    console.log(`Validated existing locked dependencies, SQLite ${validation.sqlite}, Electron ${validation.electron}.`);
    return { ...identity, validation, reused: true };
  }
  assert.ok(await exists(npm), 'Use the managed Node/npm from self_change_contract, or a Node installation that includes npm.');
  // This flag applies to this installation only. Explicit lifecycles run below.
  await npmCommand(repository, npm, ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  // Other dependencies keep their normal setup, including custom install hooks.
  await runDependencyLifecycles(repository, npm);
  await runRootLifecycles(repository, npm);
  const validation = await validateDependencies(repository), receipt = { ...identity, validation };
  await writeFile(receiptPath, JSON.stringify(receipt));
  console.log(`Installed locked dependencies with official SQLite prebuild, SQLite ${validation.sqlite}, Electron ${validation.electron}.`);
  return { ...receipt, reused: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installDependencies(process.cwd(), { reuse: process.argv.includes('--reuse') }).catch(error => { console.error(error); process.exitCode = 1; });
}
