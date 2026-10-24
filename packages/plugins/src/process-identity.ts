import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let ownIdentity: Promise<string | null> | undefined;
async function inspect(pid: number): Promise<string | null> {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    if (process.platform === 'win32') {
      const executable = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const { stdout } = await promisify(execFile)(executable, ['-NoProfile', '-NonInteractive', '-Command', `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){$p.StartTime.ToUniversalTime().Ticks.ToString()}`], { windowsHide: true, timeout: 5000, maxBuffer: 4096 });
      const value = stdout.trim(); return /^\d{15,20}$/.test(value) ? value : null;
    }
    if (process.platform === 'linux') {
      const value = await readFile(`/proc/${pid}/stat`, 'utf8'), fields = value.slice(value.lastIndexOf(')') + 2).split(' ');
      return (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim() + ':' + fields[19];
    }
    return null;
  } catch { return null; }
}
/** A PID alone can name an unrelated process after a restart or reboot. */
export function processStartIdentity(pid: number): Promise<string | null> {
  if (pid === process.pid) return ownIdentity ??= inspect(pid);
  return inspect(pid);
}
