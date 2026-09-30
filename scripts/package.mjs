import { cp, mkdir, writeFile, copyFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { rcedit } from 'rcedit';
import { bundleDevelopment } from './bundle-development.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64' || process.version !== 'v24.21.0') {
  throw new Error('Package with the verified Windows x64 Node 24.21.0 runtime.');
}
const root = process.env.ADA_PACKAGE_DIR ?? 'release/Ada';
const runtimeFiles = (path) => !path.endsWith('.map');
const { requireIntegratedSource } = createRequire(import.meta.url)('../dist/server/release-source.cjs');
const adopted = await requireIntegratedSource(process.cwd(), process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA, 'Ada'), 'git', process.argv.includes('--installer'));
if (adopted.length) console.log(`Integrated adopted source: ${adopted.map(item => item.commit).join(', ')}`);
await mkdir(root, { recursive: true });
await cp('node_modules/electron/dist', root, { recursive: true });
await rm(join(root, 'resources/default_app.asar'), { force: true });
const appDirectory = join(root, 'resources/app');
await mkdir(appDirectory, { recursive: true });
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'ada', version, main: 'main.cjs' }));
await cp('dist/desktop', appDirectory, { recursive: true, filter: runtimeFiles });
const managerDirectory = join(root, 'resources/manager');
await mkdir(managerDirectory, { recursive: true });
await cp('dist/desktop/renderer', join(managerDirectory, 'renderer'), { recursive: true, filter: runtimeFiles });
await cp('dist/desktop/assets', join(managerDirectory, 'assets'), { recursive: true });
await copyFile('dist/desktop/preload.cjs', join(managerDirectory, 'preload.cjs'));
await mkdir(join(appDirectory, 'licenses'), { recursive: true });
await copyFile('apps/desktop/src/renderer/design-system/brands/LICENSE', join(appDirectory, 'licenses/lobe-icons.txt'));
await cp('dist/server', join(root, 'resources/server'), { recursive: true, filter: runtimeFiles });
await copyFile(process.execPath, join(root, 'resources/server/node.exe'));
const copied = new Set();
async function copyDependency(name) {
  if (copied.has(name)) return;
  copied.add(name);
  const source = join('node_modules', name);
  const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  await cp(source, join(root, 'resources/server/node_modules', name), { recursive: true, filter: runtimeFiles });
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
// PDF parsing uses the legacy Node build and its fonts, cmaps and wasm assets.
for (const path of ['pdfjs-dist/build', 'pdfjs-dist/web', 'pdfjs-dist/types', 'pdfjs-dist/legacy/web', 'better-sqlite3/deps', 'better-sqlite3/src']) {
  await rm(join(root, 'resources/server/node_modules', path), { recursive: true, force: true });
}
await bundleDevelopment(root);
await copyFile(join(root, 'electron.exe'), join(root, 'Ada.exe'));
await rm(join(root, 'electron.exe'), { force: true });
await rcedit(join(root, 'Ada.exe'), { icon: 'apps/desktop/assets/ada.ico', 'version-string': { ProductName: 'Ada', FileDescription: 'Ada', CompanyName: 'Ada', OriginalFilename: 'Ada.exe' } });
console.log(`Portable Windows build: ${root}/Ada.exe`);
