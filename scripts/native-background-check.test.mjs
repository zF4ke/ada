import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBackgroundCheck, nativeBackgroundCheck } from './native-background-check.mjs';

const execute = promisify(execFile);
const helper = await buildBackgroundCheck();
const identity = async () => JSON.parse((await execute(helper, ['--identity'], { windowsHide: true })).stdout);

if (process.argv.includes('--private-fixture')) {
  const own = await identity();
  assert.equal(own.desktop, process.env.ADA_CHECK_DESKTOP);
  assert.match(own.desktop, /^AdaCheck_[0-9a-f]{32}$/);
  const directory = process.argv.at(-1);
  const main = join(directory, 'fixture.cjs');
  // Confirm the inherited desktop inside Electron before creating its first native window.
  await writeFile(main, `const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const identity=JSON.parse(execFileSync(${JSON.stringify(helper)},['--identity'],{windowsHide:true,encoding:'utf8'}));
assert.equal(identity.desktop,process.env.ADA_CHECK_DESKTOP);
assert.match(identity.desktop,/^AdaCheck_[0-9a-f]{32}$/);
const {app,BrowserWindow}=require('electron');
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
app.whenReady().then(()=>{const w=new BrowserWindow({x:120,y:100,width:640,height:480,show:true,webPreferences:{backgroundThrottling:false}});w.loadURL('data:text/html,<body style="margin:0;background:rgb(23,117,201);color:white">Private desktop fixture</body>');w.show();w.focus();});`);
  const { _electron: electron } = await import('playwright');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const desktop = await electron.launch({ args: [main], env, timeout: 20_000 });
  try {
    const window = await desktop.firstWindow();
    await window.getByText('Private desktop fixture').waitFor();
    const geometry = await desktop.evaluate(({ BrowserWindow, screen }) => ({ bounds: BrowserWindow.getAllWindows()[0].getBounds(), display: screen.getPrimaryDisplay().bounds, workArea: screen.getPrimaryDisplay().workArea }));
    assert.equal(geometry.bounds.x, 120);
    assert.equal(geometry.bounds.y, 100);
    assert.equal(geometry.bounds.width, 640);
    assert.ok(geometry.display.width >= 640);
    const screenshot = await window.screenshot({ path: join(directory, 'private-desktop.png'), timeout: 10_000 });
    assert.ok(screenshot.length > 1000);
    await writeFile(join(directory, 'result.json'), JSON.stringify({ identity: own, geometry, screenshotBytes: screenshot.length }, null, 2));
  } finally { await desktop.close(); }
} else {
  const directory = await mkdtemp(resolve('tmp/native-background-check/qualification-'));
  const before = await identity();
  assert.notEqual(before.desktop, process.env.ADA_CHECK_DESKTOP);
  const code = await nativeBackgroundCheck([fileURLToPath(import.meta.url), '--private-fixture', directory]);
  assert.equal(code, 0);
  const after = await identity();
  const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'));
  // An owner's concurrent app switch is possible; preserve both observations instead of blaming it on the check.
  const report = { before, after, foregroundUnchanged: before.foreground === after.foreground, ...result };
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ directory, ...report }, null, 2));
}
