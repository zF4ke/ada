import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function buildNative() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The process helper currently targets Windows x64.');
  for (const name of ['AdaJob', 'AdaScreen']) await compile(name);
}

async function compile(name) {
  const source = `apps/server/native/${name}.cs`, directory = 'dist/server';
  const hash = createHash('sha256').update(await readFile(source)).digest('hex');
  const stamp = join(directory, `${name}.build`);
  if (await readFile(stamp, 'utf8').catch(() => '') === hash && await access(join(directory, `${name}.exe`)).then(() => true, () => false)) return;
  await mkdir(directory, { recursive: true });
  const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  await promisify(execFile)(compiler, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', '/nowarn:0649',
    '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', `/out:${resolve(directory, `${name}.exe`)}`, resolve(source)], { windowsHide: true });
  await writeFile(join(directory, `${name}.exe.config`), '<?xml version="1.0"?><configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.8"/></startup></configuration>');
  await writeFile(stamp, hash);
}
