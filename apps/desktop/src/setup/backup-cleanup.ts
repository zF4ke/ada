import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { protectedInstallBackups } from './install-recovery.ts';

export async function startBackupCleanup(executable: string, data: string) {
  const target = join(data, 'app');
  if (resolve(dirname(executable)).toLowerCase() !== resolve(target).toLowerCase()) return;
  const entries = await readdir(data).catch(() => []);
  const protectedPaths = await protectedInstallBackups(data);
  if (!entries.some(name => /^app\.previous-\d+(?:-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?$/i.test(name) && !protectedPaths.has(resolve(data, name).toLowerCase()))) return;
  const node = join(target, 'resources', 'server', 'node.exe');
  const cleaner = join(target, 'resources', 'server', 'cleanup-backups.cjs');
  const child = spawn(node, [cleaner, data], { detached: true, stdio: 'ignore', windowsHide: true });
  child.once('error', error => console.warn('Ada backup cleanup could not start:', error));
  child.unref();
}
