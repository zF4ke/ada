import { cp, mkdir, writeFile, copyFile, readFile, readdir, rm, mkdtemp, rename, lstat, realpath } from 'node:fs/promises';
import { join, resolve, relative, dirname, basename } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { rcedit } from 'rcedit';
import { bundleDevelopment } from './bundle-development.mjs';
import { bundleSearch } from './bundle-search.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64' || process.version !== 'v24.21.0') {
  throw new Error('Package with the verified Windows x64 Node 24.21.0 runtime.');
}
// Shared Setup always consumes release/Ada, regardless of an isolated preview destination.
const output = resolve(process.argv.includes('--installer') ? 'release/Ada' : process.env.ADA_PACKAGE_DIR ?? 'release/Ada');
const workspace = await realpath(process.cwd());
const inside = path => { const value = relative(workspace, path); return value && value !== '..' && !value.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && !value.includes(':'); };
if (!inside(output)) throw new Error('Package into a named folder inside this checkout.');
const runtimeFiles = (path) => !path.endsWith('.map');
const integratedHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
const { requireIntegratedSource } = createRequire(import.meta.url)('../dist/server/release-source.cjs');
const adopted = await requireIntegratedSource(process.cwd(), process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA, 'Ada'), 'git', process.argv.includes('--installer'));
if (adopted.length) console.log(`Integrated adopted source: ${adopted.map(item => item.commit).join(', ')}`);
await mkdir(dirname(output), { recursive: true });
if (!inside(await realpath(dirname(output)))) throw new Error('The package parent resolves outside this checkout.');
let previous = false;
const entry = await lstat(output).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
if (entry) {
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('The package destination must be a normal folder.');
  const metadata = JSON.parse(await readFile(join(output, 'resources/app/package.json'), 'utf8'));
  if (metadata.name !== 'ada') throw new Error('The destination is not a generated Ada package.');
  previous = true;
}
// A fresh staging folder prevents removed modules and source maps surviving a rebuild.
const root = await mkdtemp(join(dirname(output), '.ada-package-'));
try {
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
await copyFile('dist/desktop/manager-entry.cjs', join(managerDirectory, 'manager-entry.cjs'));
await copyFile('dist/desktop/desktop.json',join(managerDirectory,'desktop.json'));
await mkdir(join(appDirectory, 'licenses'), { recursive: true });
await copyFile('apps/desktop/src/renderer/design-system/brands/LICENSE', join(appDirectory, 'licenses/lobe-icons.txt'));
await copyFile('apps/desktop/src/renderer/design-system/brands/SIMPLE-ICONS-LICENSE', join(appDirectory, 'licenses/simple-icons.txt'));
// Bundled dependencies retain their notices without duplicate runtime packages.
const bundledNoticePackages = [
  '@modelcontextprotocol/client', '@modelcontextprotocol/core',
  '@modelcontextprotocol/client/node_modules/zod', 'eventsource', 'eventsource-parser', 'jose', 'pkce-challenge',
  'linkedom', '@acemir/cssom', 'css-select', 'boolbase', 'css-what', 'domhandler',
  'domelementtype', 'domutils', 'dom-serializer', 'entities', 'nth-check',
  'html-escaper', 'htmlparser2', 'uhyphen',
  'htmlparser2/node_modules/domelementtype', 'htmlparser2/node_modules/domhandler',
  'htmlparser2/node_modules/domutils', 'htmlparser2/node_modules/dom-serializer',
  'htmlparser2/node_modules/dom-serializer/node_modules/entities',
  'htmlparser2/node_modules/entities',
];
for (const name of bundledNoticePackages) {
  const directory = join('node_modules', name), metadata = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  const notices = (await readdir(directory)).filter(file => /^(?:licen[sc]e|notice)(?:[.-]|$)/i.test(file));
  if (!notices.length) throw new Error(`Missing bundled dependency notice: ${metadata.name}`);
  for (const notice of notices) await copyFile(join(directory, notice), join(appDirectory, 'licenses', `${metadata.name.replaceAll('/', '-').replaceAll('@', '')}-${metadata.version}-${notice}`));
}
await cp('dist/server', join(root, 'resources/server'), { recursive: true, filter: runtimeFiles });
await cp('dist/plugin-host',join(root,'resources/plugin-host'),{recursive:true,filter:runtimeFiles});
const artifactSetup = join(root, 'resources/server/artifacts');
await mkdir(artifactSetup, { recursive: true });
await copyFile('scripts/setup-artifact-runtime.mjs', join(artifactSetup, 'setup-artifact-runtime.mjs'));
await copyFile('scripts/artifact-python.mjs', join(artifactSetup, 'artifact-python.mjs'));
await copyFile('scripts/setup-document-renderer.mjs', join(artifactSetup, 'setup-document-renderer.mjs'));
await copyFile('resources/document-renderer.json', join(artifactSetup, 'document-renderer.json'));
await cp('resources/skills', join(artifactSetup, 'skills'), { recursive: true });
const packagedRuntime = JSON.parse(await readFile(join(root, 'resources/server/runtime.json'), 'utf8'));
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
if (integratedHead !== buildCommit || packagedRuntime.build?.commit !== buildCommit) throw new Error('The package source changed or its runtime is from an older commit. Rebuild Ada before packaging.');
const ancestors = execFileSync('git', ['rev-list', buildCommit], { encoding: 'utf8', windowsHide: true }).trim().split('\n');
await writeFile(join(root, 'resources/server/source-integration.json'), JSON.stringify({ version: 1, buildCommit,
  supportedCommits: [...new Set([...ancestors, ...adopted.map(item => item.commit)])] }));
await copyFile(process.execPath, join(root, 'resources/server/node.exe'));
await bundleSearch(join(root, 'resources/server'));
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
const sqlitePrebuilds = join(root, 'resources/server/node_modules/better-sqlite3/prebuilds');
for (const name of await readdir(sqlitePrebuilds)) if (name !== `${process.platform}-${process.arch}.node`) await rm(join(sqlitePrebuilds, name));
await copyDependency('sqlite-vec');
await copyDependency('sqlite-vec-windows-x64');
await copyDependency('ajv');
await copyDependency('playwright-core');
await copyDependency('pdfjs-dist');
await copyDependency('@napi-rs/canvas');
await copyDependency('@napi-rs/canvas-win32-x64-msvc');
for(const name of ['better-sqlite3','sqlite-vec','sqlite-vec-windows-x64'])await cp(join(root,'resources/server/node_modules',name),join(root,'resources/plugin-host/node_modules',name),{recursive:true,filter:runtimeFiles});
// PDF parsing uses the legacy Node build and its fonts, cmaps and wasm assets.
for (const path of ['pdfjs-dist/build', 'pdfjs-dist/web', 'pdfjs-dist/types', 'pdfjs-dist/legacy/web', 'better-sqlite3/deps', 'better-sqlite3/src']) {
  await rm(join(root, 'resources/server/node_modules', path), { recursive: true, force: true });
}
await bundleDevelopment(root);
await copyFile(join(root, 'electron.exe'), join(root, 'Ada.exe'));
await rm(join(root, 'electron.exe'), { force: true });
await rcedit(join(root, 'Ada.exe'), { icon: 'apps/desktop/assets/ada.ico', 'version-string': { ProductName: 'Ada', FileDescription: 'Ada', CompanyName: 'Ada', OriginalFilename: 'Ada.exe' } });
const backup = `${root}.previous`;
if (previous) await rename(output, backup);
try { await rename(root, output); }
catch (error) { if (previous) await rename(backup, output); throw error; }
if (previous) {
  if (!inside(resolve(backup)) || !basename(backup).startsWith('.ada-package-')) throw new Error('Unexpected package backup path.');
  await rm(backup, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log(`Portable Windows build: ${output}/Ada.exe`);
} finally {
  if (!inside(resolve(root)) || !basename(root).startsWith('.ada-package-')) throw new Error('Unexpected package staging path.');
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
