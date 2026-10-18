import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { cp, mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';
import { buildNative } from './build-native.mjs';

async function main() {
  if (!process.argv.includes('--copy-installed')) throw new Error('Use --copy-installed for the disposable, signed-out native Discord check.');
  await buildNative();
  const root = await mkdtemp(join(tmpdir(), 'Ada Discord qualification '));
  const worker = new BackgroundWorkspace(resolve('dist/server/AdaBackground.exe'), 10000);
  const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
  await rm('artifacts/background-workspace/discord-result.json', { force: true });
  try {
    const installedRoot = join(process.env.LOCALAPPDATA, 'Discord');
    const versions = (await readdir(installedRoot)).filter(name => /^app-\d+\.\d+\.\d+$/.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    assert.ok(versions.length, 'An installed program is required. No profile is copied.');
    const source = join(installedRoot, versions.at(-1)), copy = join(root, versions.at(-1)), profile = join(root, 'profile');
    const before = { executable: await digest(join(source, 'Discord.exe')), archive: await digest(join(source, 'resources/_app.asar')) };
    console.log('Copying Discord program files to the disposable qualification directory.');
    await cp(source, copy, { recursive: true }); await mkdir(profile);
    // Reconstruct only public program-install metadata. Never copy account/profile data.
    const installed = new DatabaseSync(join(installedRoot, 'installer.db'), { readOnly: true });
    const isolated = new DatabaseSync(join(root, 'installer.db'));
    try {
      isolated.exec('CREATE TABLE key_values (key TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL)');
      const insert = isolated.prepare('INSERT INTO key_values (key,value) VALUES (?,?)');
      insert.run('install_id', JSON.stringify(randomUUID()));
      for (const row of installed.prepare("SELECT key,value FROM key_values WHERE key LIKE 'host/app/%' OR key LIKE 'latest/host/app/%'").all()) {
        assert.ok(!row.value.toLowerCase().includes(installedRoot.toLowerCase()) && !row.value.includes(installedRoot.replaceAll('\\', '\\\\')), 'Install metadata must contain no owner install path.');
        insert.run(row.key, row.value);
      }
    } finally { installed.close(); isolated.close(); }
    const wrapper = join(root, 'Launch.cs'), executable = join(root, 'Launch.exe');
    await writeFile(wrapper, `using System;using System.Diagnostics;class Launch{static int Main(string[]args){var start=new ProcessStartInfo(args[0],"--multi-instance --disable-gpu --force-renderer-accessibility"){UseShellExecute=false,WorkingDirectory=System.IO.Path.GetDirectoryName(args[0])};start.EnvironmentVariables["DISCORD_USER_DATA_DIR"]=args[1];using(var process=Process.Start(start)){process.WaitForExit();return process.ExitCode;}}}`);
    await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
      ['/nologo', '/target:exe', `/out:${executable}`, wrapper], { windowsHide: true });
    await worker.launch(executable, [join(copy, 'Discord.exe'), profile], root, root);
    let target, inspection;
    for (let i = 0; i < 120; i++) {
      const windows = (await worker.request('windows')).value.windows;
      target = windows.find(window => /Discord/i.test(window.title));
      if (target) {
        try {
          inspection = await worker.request('inspect', { window: target.window });
          if (inspection.value.controls.some(control => control.type === 'ControlType.Edit' && control.actions.includes('setValue'))) break;
        } catch { /* The startup window may be replaced. No input has been sent. */ }
      }
      await delay(500);
    }
    assert.ok(target && inspection, 'The copied native Discord must expose an owned window.');
    const edit = inspection.value.controls.find(control => control.type === 'ControlType.Edit' && control.actions.includes('setValue') && /e.?mail|phone|telefone/i.test(control.name));
    await mkdir('artifacts/background-workspace', { recursive: true });
    await writeFile('artifacts/background-workspace/discord-controls.json', JSON.stringify(inspection.value, null, 2));
    assert.ok(edit, 'Only the signed-out email field is eligible for this check.');
    await worker.request('act', { window: target.window, observation: inspection.value.observation, action: 'setValue', control: edit.control, text: 'ada-fixture@invalid.invalid' });
    await delay(200);
    const after = await worker.request('inspect', { window: target.window });
    assert.ok(after.value.controls.some(control => control.state.value === 'ada-fixture@invalid.invalid'), 'The signed-out native form must expose the exact synthetic value.');
    const frame = await worker.request('capture', { window: target.window });
    await writeFile('artifacts/background-workspace/discord.png', Buffer.from(frame.value.png, 'base64'));
    assert.equal(await digest(join(source, 'Discord.exe')), before.executable);
    assert.equal(await digest(join(source, 'resources/_app.asar')), before.archive);
    assert.ok((await readdir(profile)).length > 0, 'Discord wrote its new profile inside the disposable root.');
    const result = { version: versions.at(-1), hashes: before, copiedProgram: true, newSignedOutProfile: true, ownedJobWindow: true,
      exactEmailValue: true, submissionAttempted: false, ownerProfilesUsed: false, globalInputSent: false, installedProgramHashesUnchanged: true };
    await writeFile('artifacts/background-workspace/discord-result.json', JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
  } finally {
    await worker.close();
    assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada Discord qualification ')));
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
