import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

async function prepare() {
  await mkdir(resolve('tmp/native-background-check'), { recursive: true });
  const moduleUrl = pathToFileURL(resolve('scripts/native-background-check.mjs')).href;
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `const {buildBackgroundCheck}=await import(${JSON.stringify(moduleUrl)});await buildBackgroundCheck();`], { windowsHide: true });
}

test('an isolated owned process keeps legacy Electron show and focus calls off the owner desktop', { timeout: 45_000 }, async () => {
  await prepare();
  const directory = await mkdtemp(resolve('tmp/native-background-check/production-'));
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const identity = async () => JSON.parse((await promisify(execFile)(resolve('tmp/native-background-check/NativeBackgroundCheck.exe'), ['--identity'], { windowsHide: true })).stdout);
  const before = await identity();
  const result = await runner.run({ attempt: randomUUID(), executable: process.execPath,
    arguments: [resolve('scripts/native-background-check.test.mjs'), '--private-fixture', directory], cwd: resolve('.'),
    environment: processEnvironment(), desktop: 'isolated',
  }, AbortSignal.timeout(35_000), async () => true);
  assert.equal(result.released, true);
  assert.equal(result.outcome, 'exited');
  assert.equal(result.exitCode, 0, result.stderr || result.error);
  assert.equal(result.desktop?.mode, 'isolated');
  const observed = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
  assert.equal(observed.identity.desktop, result.desktop?.name);
  assert.equal(observed.geometry.bounds.x, 120);
  assert.ok(observed.screenshotBytes > 1000);
  const after = await identity();
  assert.equal(after.desktop, before.desktop);
  await writeFile(join(directory, 'owner-foreground.json'), JSON.stringify({ before, after, unchanged: before.foreground === after.foreground }));
});

test('cancelling an isolated process releases its writing descendants', { timeout: 15_000 }, async () => {
  await mkdir(resolve('tmp/native-background-check'), { recursive: true });
  const directory = await mkdtemp(resolve('tmp/native-background-check/cancel-'));
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const script = "setInterval(()=>require('node:fs').appendFileSync('writes','x'),20)";
  const root = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(script)}],{stdio:'ignore',detached:true}).unref();`;
  const result = await runner.run({ attempt: randomUUID(), executable: process.execPath, arguments: ['-e', root], cwd: directory, desktop: 'isolated' }, AbortSignal.timeout(700), async () => true);
  assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true);
  assert.equal(result.desktop?.mode, 'isolated');
  const before = await readFile(join(directory, 'writes'), 'utf8');
  await new Promise(done => setTimeout(done, 100));
  assert.equal(await readFile(join(directory, 'writes'), 'utf8'), before);
});
