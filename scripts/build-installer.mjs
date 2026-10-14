import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import './build-setup-icon.mjs';

// Unsigned per-user installer. Requires NSIS 3 (winget install NSIS.NSIS).
// Produces release/Ada-Setup-<version>.exe from the packaged release/Ada folder.
if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the installer on Windows x64.');
}
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Unversioned package: ${version}`);
const runtime = JSON.parse(await readFile('release/Ada/resources/server/runtime.json', 'utf8'));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
if (runtime.build?.version !== version || runtime.build?.commit !== head) throw new Error('The installer package is from another version or source commit. Rebuild release/Ada before compiling Setup.');
await stat('release/Ada/Ada.exe').catch(() => {
  throw new Error('Run npm run package first: release/Ada/Ada.exe is missing.');
});
const candidates = ['C:\\Program Files (x86)\\NSIS\\makensis.exe', 'makensis.exe'];
let makensis = null;
for (const candidate of candidates) {
  try {
    execFileSync(candidate, ['-VERSION'], { stdio: 'ignore' });
    makensis = candidate;
    break;
  } catch { /* try the next candidate */ }
}
if (!makensis) throw new Error('NSIS 3 is missing: winget install NSIS.NSIS, then rerun.');
execFileSync(makensis, [
  `/DVERSION=${version}`,
  `/DSOURCE=${resolve('release/Ada')}`,
  `/DICON=${resolve('apps/desktop/assets/ada-setup.ico')}`,
  `/DAPPICON=${resolve('apps/desktop/assets/ada.ico')}`,
  `/DOUT=${resolve('release')}`,
  `scripts\\Ada.nsi`,
], { stdio: 'inherit' });
const setup = `release/Ada-Setup-${version}.exe`;
const bytes = (await stat(setup)).size;
console.log(`Installer: ${setup} (${(bytes / 1048576).toFixed(1)} MB, unsigned, per-user)`);
