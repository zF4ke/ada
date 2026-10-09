import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { powershellCommand } from '../apps/server/src/work/shell-command.ts';

test('task shell suppresses progress metadata while preserving Unicode and terminating errors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada shell fixture '));
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const run = (script: string) => runner.run({ attempt: randomUUID(), cwd: root, ...powershellCommand(script),
    environment: processEnvironment() }, new AbortController().signal, async () => true);
  try {
    const success = await run("Write-Progress -Activity 'Fixture progress' -Status 'Reading' -PercentComplete 50; Write-Output 'café 日本語'");
    assert.equal(success.exitCode, 0);
    assert.equal(success.stdout.trim(), 'café 日本語');
    assert.equal(success.stderr, '', 'Progress is UI metadata, not model-visible error evidence.');
    const failure = await run("Get-Content -LiteralPath 'missing-fixture.txt'; Write-Output 'should not run'");
    assert.notEqual(failure.exitCode, 0);
    assert.ok(failure.stderr.includes('missing-fixture.txt'));
    assert.ok(!failure.stdout.includes('should not run'));
    assert.equal(failure.released, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('task PATH resolves bundled search tools without a coding harness on the owner PATH', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada search fixture '));
  try {
    const tools = join(root, 'tools/ripgrep');
    await mkdir(tools, { recursive: true });
    // A stand-in executable tests real command resolution without downloading in the suite.
    await copyFile(process.execPath, join(tools, 'rg.exe'));
    const environment = processEnvironment(undefined, root);
    const key = Object.keys(environment).find(key => key.toLowerCase() === 'path')!;
    environment[key] = tools;
    const result = await new WindowsProcess(resolve('dist/server/AdaJob.exe')).run({
      attempt: randomUUID(), cwd: root, ...powershellCommand("rg.exe -e \"process.stdout.write('bundled search resolved')\""), environment,
    }, new AbortController().signal, async () => true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, 'bundled search resolved');
    assert.equal(result.released, true);
    const configuredPath = processEnvironment(undefined, root)[key];
    assert.ok(configuredPath);
    assert.equal(configuredPath.split(';')[0], tools);
  } finally { await rm(root, { recursive: true, force: true }); }
});
