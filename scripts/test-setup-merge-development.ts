import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ensureDevelopment } from '../apps/server/src/self-change/development.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { EngineState, type EngineInstallation } from '../apps/server/src/self-change/engine-state.ts';

async function main() {
  const [, , directory, executable] = process.argv;
  if (!directory || !executable) throw new Error('Pass a disposable merge home and its native process helper.');
  const home = resolve(directory), helper = resolve(executable);
  const installed = await new EngineState(home).read<EngineInstallation>(join(home, 'engine-releases/installed.json'));
  assert.equal(installed?.server, join(home, 'app/resources/server/main.cjs'));
  const checkout = await ensureDevelopment(home, new WindowsProcess(helper), AbortSignal.timeout(120000));
  assert.equal(checkout, join(home, 'development/checkout'));
  assert.equal(JSON.parse(await readFile(join(checkout, 'package.json'), 'utf8')).name, 'ada');
  assert.ok((await stat(join(home, 'development/toolchain/git/cmd/git.exe'))).isFile());
  assert.ok((await stat(join(home, 'development/toolchain/node.exe'))).isFile());
  console.log('The standalone merge workspace can provision its verified source and build tools.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
