import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join, relative, resolve, sep } from 'node:path';
import { RuntimeReleases } from '../../../server/src/self-change/releases.ts';

const run = promisify(execFile);

function within(parent: string, child: string) {
  const path = relative(resolve(parent), resolve(child));
  if (!path || path === '..' || path.startsWith(`..${sep}`) || resolve(path) === path) throw new Error('Invalid installer destination.');
}

async function runningInstalledAda(target: string) {
  const script = 'Get-Process Ada -ErrorAction SilentlyContinue | Select-Object Id,Path | ConvertTo-Json -Compress';
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
  if (!stdout.trim()) return false;
  const parsed = JSON.parse(stdout) as { Id: number; Path: string | null } | Array<{ Id: number; Path: string | null }>;
  return (Array.isArray(parsed) ? parsed : [parsed]).some(process => process.Path?.toLowerCase() === join(target, 'Ada.exe').toLowerCase());
}

async function serverRunsOutsideApp(data: string, target: string) {
  const record = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')) as { pid?: unknown };
  if (!Number.isInteger(record.pid)) return false;
  const script = `Get-CimInstance Win32_Process -Filter "ProcessId=${record.pid}" | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
  if (!stdout.trim()) return false;
  const process = JSON.parse(stdout) as { ExecutablePath?: string; CommandLine?: string };
  if (!process.ExecutablePath || !process.CommandLine) return false;
  const appPath = `${resolve(target).toLowerCase()}${sep}`;
  return !process.ExecutablePath.toLowerCase().startsWith(appPath) && !process.CommandLine.toLowerCase().includes(appPath);
}

async function files(root: string, path = root): Promise<Array<{ path: string; size: number }>> {
  const found: Array<{ path: string; size: number }> = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) found.push(...await files(root, child));
    else if (entry.isFile()) found.push({ path: child, size: (await stat(child)).size });
  }
  return found;
}

export async function installAda(source: string, data: string, report: (percent: number, label: string) => void) {
  const target = join(data, 'app');
  const staging = join(data, `app.setup-${process.pid}`);
  const backup = join(data, `app.previous-${process.pid}`);
  for (const path of [target, staging, backup]) within(data, path);
  if (resolve(source).toLowerCase() === resolve(target).toLowerCase()) throw new Error('Run the installer, not the installed application.');
  if (await runningInstalledAda(target)) throw new Error('Ada is still open. Choose Quit desktop from its tray icon, then try again.');
  report(3, 'Preparing the update');
  const stop = join(source, 'resources', 'server', 'stop-server.cjs');
  const node = join(source, 'resources', 'server', 'node.exe');
  let restartRequired = false;
  try { await run(node, [stop, data], { windowsHide: true, timeout: 30000 }); }
  catch (error) {
    if ((error as { code?: number }).code === 20) {
      if (!await serverRunsOutsideApp(data, target)) throw new Error('An older Ada server is using the installed app. Restart Windows, then run Setup again.');
      restartRequired = true;
    } else {
      console.error('Ada server shutdown failed:', error);
      throw new Error("Ada's background server could not stop. Quit Ada and try again.");
    }
  }
  const releases = new RuntimeReleases(data);
  const selected = await releases.selection();
  if (selected?.current) {
    const active = await releases.verify(selected.current);
    const incoming = JSON.parse(await readFile(join(source, 'resources', 'server', 'runtime.json'), 'utf8')) as { schema?: number };
    if (active.release.metadata.schema !== incoming.schema) throw new Error('The installed app and active update use different data versions. Restore the active update before installing.');
  }
  await mkdir(data, { recursive: true });
  await rm(staging, { recursive: true, force: true });
  const items = await files(source);
  const total = items.reduce((sum, item) => sum + item.size, 0);
  let copied = 0;
  try {
    for (const item of items) {
      const destination = join(staging, relative(source, item.path));
      within(staging, destination);
      await mkdir(join(destination, '..'), { recursive: true });
      await copyFile(item.path, destination);
      copied += item.size;
      report(5 + Math.round(87 * copied / Math.max(total, 1)), 'Copying Ada');
    }
    if (await runningInstalledAda(target)) throw new Error('Ada opened during the update. Quit it from the tray, then try again.');
    report(94, 'Finishing the update');
    await rm(backup, { recursive: true, force: true });
    let previous = false;
    try { await rename(target, backup); previous = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    try { await rename(staging, target); }
    catch (error) {
      if (previous) await rename(backup, target);
      throw error;
    }
    if (selected?.current) await releases.select(null, selected.current, selected.checkpointId, 'Setup activated the installed version. The previous self-updated version is available to restore.');
    report(98, 'Updating shortcuts');
    return { target, backup: previous ? backup : null, restartRequired };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
