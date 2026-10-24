import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, copyFile } from 'node:fs/promises';
import { join, resolve, parse } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { protectDataDirectory, dataDirectoryHelper, dataDirectoryPolicy, type DataDirectoryProgress } from '../apps/server/src/security/data-directory.ts';
import { holdDataDirectory } from '../scripts/data-directory-fixture.ts';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const native = { skip: process.platform !== 'win32' };

test('client-only and retained client overlays resolve their own permission helper without a Server component', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada client-only permission helper '));
  try {
    const resources = join(root, 'resources'), app = join(resources, 'app'), helper = join(resources, 'plugin-host', 'AdaDataDirectory.exe');
    await mkdir(app, { recursive: true }); await mkdir(join(resources, 'plugin-host')); await writeFile(helper, 'presence fixture');
    assert.equal(dataDirectoryHelper(app, resources), helper);
    const retained = join(root, 'runtime-release'), retainedHelper = join(retained, 'plugin-host', 'AdaDataDirectory.exe');
    await mkdir(join(retained, 'desktop'), { recursive: true }); await mkdir(join(retained, 'plugin-host')); await writeFile(retainedHelper, 'retained permission helper');
    assert.equal(dataDirectoryHelper(join(retained, 'desktop'), resources), retainedHelper);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('concurrent native provisioners repair one retained tree once, then use the exact ACL fast path', native, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native ACL café 日本語 😀 '));
  const stages: DataDirectoryProgress[][] = [];
  try {
    for (let i = 0; i < 20; i++) {
      await mkdir(join(directory, String(i), 'nested'), { recursive: true });
      await Promise.all(Array.from({ length: 25 }, (_, j) => writeFile(join(directory, String(i), 'nested', `${j}.txt`), 'retained fixture')));
    }
    const began = performance.now();
    await Promise.all(Array.from({ length: 4 }, async () => {
      const output: DataDirectoryProgress[] = []; stages.push(output);
      await protectDataDirectory(directory, value => output.push(value));
    }));
    assert.equal(stages.flat().filter(value => value.stage === 'repairing').length, 1);
    for (const output of stages) {
      assert.equal(output.at(-1)?.stage, 'complete');
      assert.deepEqual(output.map(value => value.elapsedMs), output.map(value => value.elapsedMs).sort((a, b) => a - b));
    }
    const script = `$root = '${directory.replaceAll("'", "''")}'; $expected = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544'); $paths = @($root) + @([IO.Directory]::GetFileSystemEntries($root, '*', 'AllDirectories')); foreach ($path in $paths) { $acl = if ([IO.Directory]::Exists($path)) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }; $rules = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])); if ($rules.Count -ne 3) { throw 'Unexpected ACE count' }; foreach ($rule in $rules) { if ($rule.IdentityReference.Value -notin $expected -or $rule.FileSystemRights -ne 'FullControl' -or $rule.AccessControlType -ne 'Allow') { throw 'Unexpected access' } } }; $paths.Count`;
    const audit = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    assert.equal(Number(audit.stdout.trim()), 541, 'Every retained file and directory must inherit only the three allowed identities.');
    const repeated: DataDirectoryProgress[] = [];
    const warm = performance.now();
    await protectDataDirectory(directory, value => repeated.push(value));
    assert.deepEqual(repeated.map(value => value.stage), ['validating', 'checking', 'complete']);
    assert.equal(await readFile(join(directory, '19', 'nested', '24.txt'), 'utf8'), 'retained fixture');
    console.log(JSON.stringify({ files: 500, nativeConcurrentMs: Math.round(warm - began), nativeWarmMs: Math.round(performance.now() - warm), stages }));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a slow owner serializes helpers across processes and abandoned ownership is recoverable', native, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'Ada slow ACL lock ')), directory = join(scratch, 'data');
  await mkdir(directory);
  let lock: Awaited<ReturnType<typeof holdDataDirectory>> | undefined;
  try {
    lock = await holdDataDirectory(directory, scratch);
    const events: DataDirectoryProgress[] = [];
    let finished = false;
    const protection = protectDataDirectory(directory, value => events.push(value)).finally(() => { finished = true; });
    await sleep(400);
    assert.equal(finished, false);
    assert.deepEqual(events.map(value => value.stage), ['validating', 'waiting']);
    lock.child.kill(); await lock.closed; lock = undefined;
    await protection;
    assert.equal(events.at(-1)?.stage, 'complete');
    assert.ok(events.find(value => value.stage === 'checking')!.elapsedMs >= 300);
  } finally { if (lock) await lock.release(); await rm(scratch, { recursive: true, force: true }); }
});

test('helper timeout fails closed while ownership is held', native, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'Ada ACL timeout ')), directory = join(scratch, 'data');
  await mkdir(directory);
  const lock = await holdDataDirectory(directory, scratch), timeout = dataDirectoryPolicy.timeoutMs;
  try {
    dataDirectoryPolicy.timeoutMs = 250;
    await assert.rejects(protectDataDirectory(directory), /could not protect/);
  } finally { dataDirectoryPolicy.timeoutMs = timeout; await lock.release(); await rm(scratch, { recursive: true, force: true }); }
});

test('cancellation refuses access while a helper waits for ownership', native, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'Ada ACL cancelled ')), directory = join(scratch, 'data');
  await mkdir(directory);
  const lock = await holdDataDirectory(directory, scratch), controller = new AbortController();
  try {
    let observedWait: () => void;
    const waiting = new Promise<void>(resolve => { observedWait = resolve; });
    const protection = protectDataDirectory(directory, value => { if (value.stage === 'waiting') observedWait(); }, controller.signal);
    await Promise.race([waiting, protection.then(() => assert.fail('Protection must wait for the fixture owner.'))]);
    controller.abort(new Error('Fixture startup cancelled.'));
    await assert.rejects(protection, /Fixture startup cancelled/);
  } finally { await lock.release(); await rm(scratch, { recursive: true, force: true }); }
});

test('invalid inheritance and extra readers trigger repair, links and broad roots stay forbidden', native, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'Ada ACL validation ')), directory = join(scratch, 'data'), link = join(scratch, 'linked');
  await mkdir(directory);
  try {
    await protectDataDirectory(directory);
    for (const change of [
      "$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'), 'Read', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))",
      "$acl.SetAccessRuleProtection($false,$true)",
      "$sid=[Security.Principal.SecurityIdentifier]::new('S-1-5-18'); $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'None', 'None', 'Allow'))",
    ]) {
      const script = `$path='${directory.replaceAll("'", "''")}'; $acl=[IO.Directory]::GetAccessControl($path); ${change}; [IO.Directory]::SetAccessControl($path,$acl)`;
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
      const events: DataDirectoryProgress[] = [];
      await protectDataDirectory(directory, value => events.push(value));
      assert.ok(events.some(value => value.stage === 'repairing'));
    }
    await symlink(directory, link, 'junction');
    await assert.rejects(protectDataDirectory(link), /linked directory/);
    await assert.rejects(protectDataDirectory(join(link, 'nested')), /linked directory/);
    for (const broad of [homedir(), parse(directory).root, process.env.LOCALAPPDATA!, process.env.SystemRoot!]) await assert.rejects(protectDataDirectory(broad), /dedicated folder/);
  } finally {
    // Remove the junction itself before deleting the disposable tree.
    await rm(link, { force: true, recursive: true });
    await rm(scratch, { recursive: true, force: true });
  }
});

test('permission helper resolves installed, bootstrap, server and self-updated bundle layouts', native, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'Ada ACL layouts ')), original = resolve('dist/server/AdaDataDirectory.exe');
  try {
    for (const [bundle, helper, resources] of [
      ['installed/resources/app', 'installed/resources/server', undefined],
      ['installed/resources/manager', 'installed/resources/server', undefined],
      ['bootstrap', 'installed/resources/server', 'installed/resources'],
      ['release/server', 'release/server', undefined],
      ['runtime/desktop', 'runtime', undefined],
    ] as const) {
      const folder = join(scratch, bundle), expected = join(scratch, helper, 'AdaDataDirectory.exe');
      await mkdir(folder, { recursive: true }); await mkdir(join(scratch, helper), { recursive: true });
      await copyFile(original, expected);
      const found = dataDirectoryHelper(folder, resources && join(scratch, resources));
      assert.equal(found, expected);
      const child = spawn(found, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      const exited = new Promise(resolve => child.once('close', resolve));
      child.stdin.end(JSON.stringify(join(scratch, 'disposable')));
      assert.equal(await exited, 1, 'Missing data must fail closed in each executable layout.');
    }
    assert.throws(() => dataDirectoryHelper(join(scratch, 'missing'), undefined), /helper is missing/);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
