import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export async function buildNative() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The process helper currently targets Windows x64.');
  for (const name of ['AdaJob', 'AdaScreen', 'AdaBackground', 'AdaDataDirectory']) await compile(name);
}

async function compile(name) {
  const sources = (name === 'AdaScreen' ? ['AdaScreen', 'AdaScreenInput', 'AdaScreenKeys', 'AdaScreenWindows', 'AdaScreenAccessibility', 'AdaScreenBrief', 'AdaScreenBriefPolicy', 'AdaScreenBriefMonitor', 'AdaControlIndicator', 'AdaControlAppearance'] : name === 'AdaBackground' ? ['AdaBackground', 'AdaBackgroundExisting', 'AdaBackgroundAccessibility'] : [name]).map(part => `apps/server/native/${part}.cs`), directory = 'dist/server';
  const digest = createHash('sha256');
  for (const source of sources) digest.update(source).update('\0').update(await readFile(source));
  const hash = digest.digest('hex');
  const stamp = join(directory, `${name}.build`);
  if (await readFile(stamp, 'utf8').catch(() => '') === hash && await access(join(directory, `${name}.exe`)).then(() => true, () => false)) return;
  await mkdir(directory, { recursive: true });
  const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const automation = ['AdaScreen', 'AdaBackground'].includes(name) ? ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map(assembly => `/reference:${join(compiler, '..', 'WPF', `${assembly}.dll`)}`) : [];
  await promisify(execFile)(compiler, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', '/nowarn:0649',
    '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', ...automation, `/out:${resolve(directory, `${name}.exe`)}`, ...sources.map(source => resolve(source))], { windowsHide: true });
  await writeFile(join(directory, `${name}.exe.config`), '<?xml version="1.0"?><configuration><startup><supportedRuntime version="v4.0" sku=".NETFramework,Version=v4.8"/></startup></configuration>');
  await writeFile(stamp, hash);
}
