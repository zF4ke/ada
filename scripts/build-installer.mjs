import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import './build-installer-art.mjs';

// Unsigned per-user installer. Requires NSIS 3 (winget install NSIS.NSIS).
// Produces release/Ada-Setup-<version>.exe from the packaged release/Ada folder.
if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the installer on Windows x64.');
}
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Unversioned package: ${version}`);
await stat('release/Ada/Ada.exe').catch(() => {
  throw new Error('Run npm run package first: release/Ada/Ada.exe is missing.');
});
await stat('dist/server/stop-server.cjs').catch(() => {
  throw new Error('Run npm run build first: dist/server/stop-server.cjs is missing.');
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
  `/DICON=${resolve('apps/desktop/assets/ada.ico')}`,
  `/DSIDEBAR=${resolve('apps/desktop/assets/installer-sidebar.bmp')}`,
  `/DHEADER=${resolve('apps/desktop/assets/installer-header.bmp')}`,
  `/DSTOPPER=${resolve('dist/server/stop-server.cjs')}`,
  `/DOUT=${resolve('release')}`,
  `scripts\\Ada.nsi`,
], { stdio: 'inherit' });
const setup = `release/Ada-Setup-${version}.exe`;
const bytes = (await stat(setup)).size;
console.log(`Installer: ${setup} (${(bytes / 1048576).toFixed(1)} MB, unsigned, per-user)`);
