import { cp, mkdir, writeFile, copyFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { rcedit } from 'rcedit';

if (process.platform !== 'win32' || process.arch !== 'x64' || process.version !== 'v24.21.0') {
  throw new Error('Package with the verified Windows x64 Node 24.21.0 runtime.');
}
const root = process.env.ADA_PACKAGE_DIR ?? 'release/Ada';
await mkdir(root, { recursive: true });
await cp('node_modules/electron/dist', root, { recursive: true });
await rm(join(root, 'resources/default_app.asar'), { force: true });
const appDirectory = join(root, 'resources/app');
await mkdir(appDirectory, { recursive: true });
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'ada', version, main: 'main.cjs' }));
await cp('dist/desktop', appDirectory, { recursive: true });
const managerDirectory = join(root, 'resources/manager');
await mkdir(managerDirectory, { recursive: true });
await cp('dist/desktop/renderer', join(managerDirectory, 'renderer'), { recursive: true });
await cp('dist/desktop/assets', join(managerDirectory, 'assets'), { recursive: true });
await copyFile('dist/desktop/preload.cjs', join(managerDirectory, 'preload.cjs'));
await mkdir(join(appDirectory, 'licenses'), { recursive: true });
await copyFile('apps/desktop/src/renderer/design-system/brands/LICENSE', join(appDirectory, 'licenses/lobe-icons.txt'));
await cp('dist/server', join(root, 'resources/server'), { recursive: true });
await copyFile(process.execPath, join(root, 'resources/server/node.exe'));
const copied = new Set();
async function copyDependency(name) {
  if (copied.has(name)) return;
  copied.add(name);
  const source = join('node_modules', name);
  const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  await cp(source, join(root, 'resources/server/node_modules', name), { recursive: true });
  for (const dependency of Object.keys(metadata.dependencies ?? {})) await copyDependency(dependency);
}
await copyDependency('better-sqlite3');
await copyDependency('sqlite-vec');
await copyDependency('sqlite-vec-windows-x64');
await copyDependency('ajv');
await copyDependency('playwright-core');
await copyDependency('pdfjs-dist');
await copyDependency('@napi-rs/canvas');
await copyDependency('@napi-rs/canvas-win32-x64-msvc');
await copyFile(join(root, 'electron.exe'), join(root, 'Ada.exe'));
await rcedit(join(root, 'Ada.exe'), { icon: 'apps/desktop/assets/ada.ico', 'version-string': { ProductName: 'Ada', FileDescription: 'Ada', CompanyName: 'Ada', OriginalFilename: 'Ada.exe' } });
console.log(`Portable Windows build: ${root}/Ada.exe`);
