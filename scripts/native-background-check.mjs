import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function buildBackgroundCheck() {
  if (process.platform !== 'win32') throw new Error('Native background checks require Windows.');
  const source = fileURLToPath(new URL('./native-background-check.cs', import.meta.url));
  const directory = resolve('tmp/native-background-check');
  const executable = join(directory, 'NativeBackgroundCheck.exe');
  const hash = createHash('sha256').update(await readFile(source)).digest('hex');
  if (await readFile(`${executable}.build`, 'utf8').catch(() => '') !== hash || !await access(executable).then(() => true, () => false)) {
    await mkdir(directory, { recursive: true });
    const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    await promisify(execFile)(compiler, ['/nologo', '/optimize+', '/platform:x64', '/nowarn:0649', '/reference:System.Web.Extensions.dll', `/out:${executable}`, source], { windowsHide: true });
    await writeFile(`${executable}.build`, hash);
  }
  return executable;
}

export async function nativeBackgroundCheck(arguments_, { executable = process.execPath, cwd = process.cwd(), timeout = 120_000 } = {}) {
  const helper = await buildBackgroundCheck();
  return new Promise((done, reject) => {
    const child = spawn(helper, [], { cwd, windowsHide: true, stdio: ['pipe', 'inherit', 'inherit'] });
    const stop = () => child.kill();
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
      signal ? reject(new Error(`Background check ended with ${signal}.`)) : done(code);
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify({ executable: resolve(executable), arguments: arguments_, cwd: resolve(cwd), timeout }) + '\n');
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length < 3) throw new Error('Usage: node scripts/native-background-check.mjs <node-script> [arguments...]');
  process.exitCode = await nativeBackgroundCheck(process.argv.slice(2));
}
