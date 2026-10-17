import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

if (process.platform !== 'win32') throw new Error('The computer-use indicator requires Windows.');
await mkdir('artifacts', { recursive: true });
const run = promisify(execFile), output = resolve('artifacts/ControlIndicatorCheck.exe');
const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
await run(compiler, ['/nologo', '/target:exe', '/platform:x64', '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll',
  `/out:${output}`, resolve('apps/server/native/AdaControlIndicator.cs'), resolve('apps/server/native/AdaControlAppearance.cs'), resolve('tests/fixtures/control-indicator.cs')], { windowsHide: true });
const result = await run(output, [], { windowsHide: true, timeout: 10_000 });
process.stdout.write(result.stdout);
await build({ entryPoints: ['tests/fixtures/screen-feedback-native.ts'], outfile: 'dist/tests/screen-feedback-native.cjs', bundle: true,
  platform: 'node', target: 'node24', format: 'cjs' });
const session = await run(process.execPath, [resolve('dist/tests/screen-feedback-native.cjs')], { windowsHide: true, timeout: 15_000 });
process.stdout.write(session.stdout);
