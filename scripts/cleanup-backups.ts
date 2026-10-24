import { execFile } from 'node:child_process';
import { readdir, realpath, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { protectedInstallBackups } from '../apps/desktop/src/setup/install-recovery.ts';

const run = promisify(execFile);
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
const backupName = /^app\.previous-\d+(?:-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?$/i;

async function backupInUse(path: string) {
  const script = 'Get-CimInstance Win32_Process | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress';
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 });
    const parsed = JSON.parse(stdout) as { ExecutablePath?: string; CommandLine?: string } | Array<{ ExecutablePath?: string; CommandLine?: string }>;
    const prefix = `${path.toLowerCase()}${sep}`;
    return (Array.isArray(parsed) ? parsed : [parsed]).some(process =>
      process.ExecutablePath?.toLowerCase().startsWith(prefix) || process.CommandLine?.toLowerCase().includes(prefix));
  } catch { return true; }
}

async function cleanup(data: string) {
  const root = await realpath(resolve(data));
  await stat(join(root, 'app', 'Ada.exe'));
  let testBusyOnce = process.env.ADA_SETUP_TEST === '1' && process.env.ADA_SETUP_TEST_CLEANUP_BUSY_ONCE === '1';
  const retryDelay = process.env.ADA_SETUP_TEST === '1' ? 1000 : 5000;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !backupName.test(entry.name)) continue;
    const path = join(root, entry.name);
    if ((await protectedInstallBackups(root)).has(resolve(path).toLowerCase())) continue;
    let remaining = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        const actual = await realpath(path);
        if (dirname(actual).toLowerCase() !== root.toLowerCase() || actual.toLowerCase() !== resolve(path).toLowerCase()) break;
        if (await backupInUse(path)) { await wait(retryDelay); continue; }
        if (testBusyOnce) { testBusyOnce = false; await wait(retryDelay); continue; }
        if ((await protectedInstallBackups(root)).has(resolve(path).toLowerCase())) break;
        await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
        remaining = false;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') { remaining = false; break; }
        if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) break;
        await wait(retryDelay);
      }
    }
    if (remaining) console.error('A previous Ada backup is still in use. Cleanup will retry when Ada opens again.');
  }
}

const data = process.argv[2];
if (!data) throw new Error('Ada data directory is required.');
cleanup(data).catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
