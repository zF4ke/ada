import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sourceCheckout } from '../apps/server/src/self-change/source-checkout.ts';

test('bundled source preserves ordinary and immutable CRLF bytes without changing the committed tree', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-source-bundle-'));
  const run = promisify(execFile), repository = join(directory, 'repository'), destination = join(directory, 'bundle');
  await mkdir(repository);
  const git = async (...args: string[]) => (await run('git', args, { cwd: repository, windowsHide: true })).stdout.trim();
  try {
    await git('init'); await git('config', 'user.name', 'Ada fixture'); await git('config', 'user.email', 'ada@example.invalid');
    await git('config', 'core.autocrlf', 'true');
    const bytes = 'first\nsecond\r\nthird\n';
    await writeFile(join(repository, 'mixed.txt'), bytes);
    await writeFile(join(repository, 'lf.txt'), 'unchanged\n');
    await git('add', '.');
    const immutablePath = 'resources/plugin-inputs/fixture/source/license.txt', immutableBytes = 'First immutable line\r\nSecond immutable line\r\n';
    await mkdir(dirname(join(repository, immutablePath)), { recursive: true });
    await writeFile(join(repository, immutablePath), immutableBytes);
    await git('-c', 'core.autocrlf=false', 'add', '--', immutablePath);
    await git('commit', '-m', 'Fixture mixed endings');
    await writeFile(join(repository, 'lf.txt'), 'unchanged\r\n');
    await git('add', '--', 'lf.txt');
    assert.equal(await git('status', '--porcelain'), '');
    const commit = await git('rev-parse', 'HEAD');
    await run(process.execPath, [resolve('scripts/bundle-source.mjs'), repository, commit, destination], { windowsHide: true });
    assert.equal(await readFile(join(destination, 'checkout/mixed.txt'), 'utf8'), bytes);
    assert.equal(await readFile(join(destination, 'checkout/lf.txt'), 'utf8'), 'unchanged\r\n');
    assert.equal(await readFile(join(destination, 'checkout', immutablePath), 'utf8'), immutableBytes);
    const manifest = JSON.parse(await readFile(join(destination, 'source.json'), 'utf8'));
    assert.equal(manifest.dirty, false); assert.equal(manifest.commit, commit);
    const status = await run('git', ['status', '--porcelain'], { cwd: join(destination, 'checkout'), windowsHide: true });
    assert.equal(status.stdout.trim(), '');
    const bundledTree = await run('git', ['write-tree'], { cwd: join(destination, 'checkout'), windowsHide: true });
    assert.equal(bundledTree.stdout.trim(), await git('rev-parse', 'HEAD^{tree}'));
    const installed = join(directory, 'installed');
    for (const file of manifest.files) {
      const target = join(installed, file.path);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(destination, 'checkout', file.path), target);
    }
    const installedCommit = await run('git', ['rev-parse', 'HEAD'], { cwd: installed, windowsHide: true });
    assert.equal(installedCommit.stdout.trim(), commit, 'The installed file inventory must retain a usable Git checkout.');
    const installedStatus = await run('git', ['status', '--porcelain'], { cwd: installed, windowsHide: true });
    assert.equal(installedStatus.stdout.trim(), '');
    await writeFile(join(repository, 'mixed.txt'), 'actual change\n');
    await assert.rejects(run(process.execPath, [resolve('scripts/bundle-source.mjs'), repository, commit, join(directory, 'rejected')], { windowsHide: true }), /Commit the source/);
    await writeFile(join(repository, 'mixed.txt'), bytes);
    await writeFile(join(repository, immutablePath), immutableBytes + 'Changed immutable content\r\n');
    await assert.rejects(run(process.execPath, [resolve('scripts/bundle-source.mjs'), repository, commit, join(directory, 'rejected-immutable')], { windowsHide: true }), /Commit the source/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('self-change contract finds a configured source checkout beside an empty task workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-source-checkout-'));
  try {
    const source = join(directory, 'checkout');
    await mkdir(join(source, '.git'), { recursive: true });
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'ada' }));
    await writeFile(join(directory, 'source-checkout.json'), `\uFEFF${JSON.stringify({ path: source })}`);
    assert.equal(await sourceCheckout(directory, {}, join(directory, 'empty')), source);
    assert.equal(await sourceCheckout(directory, { ADA_SOURCE_REPOSITORY: join(directory, 'missing') }, join(directory, 'empty')), source);
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'unrelated' }));
    assert.equal(await sourceCheckout(directory, {}, join(directory, 'empty')), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('installed candidate source bundles support Windows paths beyond MAX_PATH', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-long-source-'));
  const run = promisify(execFile), repository = join(directory, 'repository');
  await mkdir(repository);
  const git = async (...args: string[]) => (await run('git', ['-c', 'core.longpaths=true', ...args], { cwd: repository, windowsHide: true })).stdout.trim();
  try {
    await git('init'); await git('config', 'user.name', 'Ada fixture'); await git('config', 'user.email', 'ada@example.invalid');
    await writeFile(join(repository, 'package.json'), '{"name":"ada"}\n');
    await git('add', '.'); await git('commit', '-m', 'Fixture source');
    const commit = await git('rev-parse', 'HEAD');
    const destination = join(directory, 'candidate', ...Array.from({ length: 5 }, (_, index) => `nested-${index}-${'x'.repeat(35)}`), 'release/resources/development/source');
    assert.ok(join(destination, 'checkout/.git').length > 260);
    await run(process.execPath, [resolve('scripts/bundle-source.mjs'), repository, commit, destination], { windowsHide: true });
    const manifest = JSON.parse(await readFile(join(destination, 'source.json'), 'utf8'));
    const checkout = join(directory, 'installed');
    for (const item of manifest.files) {
      const target = join(checkout, item.path); await mkdir(dirname(target), { recursive: true });
      await copyFile(join(destination, 'checkout', item.path), target);
    }
    const bundledGit = async (...args: string[]) => (await run('git', ['-c', 'core.longpaths=true', ...args], { cwd: checkout, windowsHide: true })).stdout.trim();
    assert.equal(await bundledGit('rev-parse', 'HEAD'), commit);
    assert.equal(await bundledGit('status', '--porcelain'), '');
    assert.equal(await bundledGit('config', '--get', 'core.longpaths'), 'true');
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('ada-long-source-'));
    await rm(directory, { recursive: true, force: true });
  }
});
