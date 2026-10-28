import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { powershellCommand } from '../apps/server/src/work/shell-command.ts';

test('task shell preserves Unicode through native pipelines and respects an explicit encoding override', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada shell native pipeline '));
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const content = 'ação β 日本語';
  const node = process.execPath.replaceAll("'", "''");
  const pipeline = `'${content}' | & '${node}' -e 'process.stdin.pipe(process.stdout)'`;
  try {
    for (const ascii of [false, true]) {
      const script = `${ascii ? '$OutputEncoding = [System.Text.Encoding]::ASCII\n' : ''}${pipeline}`;
      const result = await runner.run({ attempt: randomUUID(), cwd: root, ...powershellCommand(script), environment: processEnvironment() }, new AbortController().signal, async () => true);
      assert.equal(result.released, true);
      assert.equal(result.exitCode, 0, result.stderr);
      assert.equal(result.stdout.trim(), ascii ? content.replace(/[^\x00-\x7f]/gu, '?') : content);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('task shell reads BOMless UTF-8 by default and preserves explicit legacy and UTF-16 decoding', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada shell file encoding '));
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const content = 'ação, café, β, ∑, →, 日本語';
  try {
    await writeFile(join(root, 'utf8.txt'), content, 'utf8');
    await writeFile(join(root, 'legacy.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    await writeFile(join(root, 'utf16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]));
    const script = `[ordered]@{
      DefaultRead = [string](Get-Content -Raw -LiteralPath 'utf8.txt')
      AliasRead = [string](gc -Raw -LiteralPath 'utf8.txt')
      ExplicitUtf8 = [string](Get-Content -Raw -LiteralPath 'utf8.txt' -Encoding UTF8)
      ExplicitDefault = [string](Get-Content -Raw -LiteralPath 'legacy.txt' -Encoding Default)
      ExpectedDefault = [System.Text.Encoding]::Default.GetString([byte[]](0x63, 0x61, 0x66, 0xe9))
      ExplicitUnicode = [string](Get-Content -Raw -LiteralPath 'utf16.txt' -Encoding Unicode)
      BomDetectedUnicode = [string](Get-Content -Raw -LiteralPath 'utf16.txt')
    } | ConvertTo-Json -Compress`;
    const result = await runner.run({ attempt: randomUUID(), cwd: root, ...powershellCommand(script), environment: processEnvironment() }, new AbortController().signal, async () => true);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.released, true);
    const reads = JSON.parse(result.stdout);
    assert.equal(reads.DefaultRead, content);
    assert.equal(reads.AliasRead, content);
    assert.equal(reads.ExplicitUtf8, content);
    assert.equal(reads.ExplicitDefault, reads.ExpectedDefault);
    assert.equal(reads.ExplicitUnicode, content);
    assert.equal(reads.BomDetectedUnicode, content);
  } finally { await rm(root, { recursive: true, force: true }); }
});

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
