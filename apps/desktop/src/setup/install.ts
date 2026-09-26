import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join, relative, resolve, sep } from 'node:path';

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
  try { await run(node, [stop, data], { windowsHide: true, timeout: 30000 }); }
  catch (error) { throw new Error(`Ada's server could not stop safely. ${(error as Error).message}`); }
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
    report(98, 'Updating shortcuts');
    return { target, backup: previous ? backup : null };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
