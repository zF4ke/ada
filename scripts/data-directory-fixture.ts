import { randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';

export async function holdDataDirectory(directory: string, scratch: string) {
  const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const executable = join(scratch, `DataDirectoryLock-${randomUUID()}.exe`);
  await promisify(execFile)(compiler, ['/nologo', '/reference:System.Web.Extensions.dll', `/out:${executable}`, resolve('tests/fixtures/data-directory-lock.cs')], { windowsHide: true });
  const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  const held = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Permission lock fixture exited before acquisition: ${code}`)));
    child.stdout.once('data', bytes => bytes.toString().trim() === 'held' ? resolve() : reject(new Error('Invalid lock fixture response.')));
  });
  child.stdin.write(`${JSON.stringify(directory)}\n`);
  await held;
  return { child, closed, async release() { child.stdin.end(); await closed; } };
}
