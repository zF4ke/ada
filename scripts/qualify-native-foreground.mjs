import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { buildNative } from './build-native.mjs';

const mode = process.argv.includes('--hooks') ? '--hooks' : '--live';
if (!process.argv.includes(mode)) throw new Error('Foreground qualification needs --live for input or --hooks for a passive hook check.');
if (process.env.ADA_CHECK_DESKTOP) throw new Error('This check must measure the real input desktop.');
const run = promisify(execFile);
await buildNative();
await mkdir('artifacts/native-foreground', { recursive: true });
const executable = resolve('artifacts/native-foreground/ScreenBriefLive.exe');
const reportPath = `artifacts/native-foreground/${mode === '--hooks' ? 'hooks' : 'result'}.json`;
const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
await run(compiler, ['/nologo', '/platform:x64', '/target:exe', '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
  '/reference:System.Web.Extensions.dll', `/out:${executable}`, resolve('tests/fixtures/screen-brief-live.cs')], { windowsHide: true });
try {
  const result = await run(executable, [mode, resolve('dist/server/AdaScreen.exe')], { windowsHide: true, timeout: 150000 });
  const report = { ...JSON.parse(result.stdout), checkedAt: new Date().toISOString(), nativeHelperSha256: createHash('sha256').update(await readFile('dist/server/AdaScreen.exe')).digest('hex') };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(JSON.stringify(report) + '\n');
} catch (error) {
  if (error.stdout) { await writeFile(reportPath, error.stdout); process.stdout.write(error.stdout); }
  process.exitCode = 1;
}
