import { cp, mkdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { bundleSource, inventory } from './bundle-source.mjs';

const run = promisify(execFile);
const git = { url: 'https://github.com/git-for-windows/git/releases/download/v2.56.0.windows.1/MinGit-2.56.0-64-bit.zip',
  hash: '064b440ff870ed5198527e8f3a92cdf5bd2fd0fedf5e718af95e3fdaddeff718', bytes: 39602073 };

export async function verifiedDownload(spec, target, retained = [], download = fetch) {
  const valid = bytes => bytes.length === spec.bytes && createHash('sha256').update(bytes).digest('hex') === spec.hash;
  const publish = async bytes => {
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, bytes, { flag: 'wx' }); await rename(temporary, target); }
    finally { await rm(temporary, { force: true }); }
    return bytes;
  };
  for (const path of [target, ...retained]) {
    const bytes = await readFile(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (bytes && valid(bytes)) return path === target ? bytes : publish(bytes);
  }
  if(process.env.ADA_COMPOSITION_OFFLINE==='1')throw new Error('The exact build-tool archive is missing from the offline cache. Keep the working version and prepare the verified source/build kit before retrying.');
  const response = await download(spec.url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Build tool download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw new Error('Build tool download differs from the official release digest.');
  return publish(bytes);
}

export async function bundleDevelopment(app) {
  const folder = join(app, 'resources/development'); await mkdir(folder, { recursive: true });
  const commit = (await run('git', ['rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim();
  await bundleSource(process.cwd(), commit, join(folder, 'source'), { allowDirty: true });
  const cache = resolve('artifacts/development'); await mkdir(cache, { recursive: true });
  const data = process.env.ADA_DATA_DIR ?? (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Ada') : null);
  const zip = data ? join(data, 'development', 'downloads', `${git.hash}.zip`) : join(cache, 'mingit.zip');
  await verifiedDownload(git, zip, [join(cache, 'mingit.zip'), ...(process.env.ADA_COMPOSITION_DEVELOPMENT?[join(process.env.ADA_COMPOSITION_DEVELOPMENT,'mingit.zip')]:[]), ...(data ? [join(data, 'app/resources/development/mingit.zip')] : [])]);
  const tools = join(cache, 'toolchain'); await rm(tools, { recursive: true, force: true }); await mkdir(tools, { recursive: true });
  const literal = value => `'${value.replaceAll("'", "''")}'`;
  const extract = `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath ${literal(zip)} -DestinationPath ${literal(join(tools, 'git'))}`;
  // A PowerShell 7 parent passes its PSModulePath, which makes Windows PowerShell load an incompatible Archive module.
  const { PSModulePath: _inherited, ...environment } = process.env;
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(extract, 'utf16le').toString('base64')], { windowsHide: true, env: environment });
  const npm = join(dirname(process.execPath), 'node_modules/npm');
  await cp(npm, join(tools, 'node_modules/npm'), { recursive: true });
  await cp(process.execPath, join(tools, 'node.exe'));
  for (const [command, entry] of [['npm', 'npm-cli'], ['npx', 'npx-cli']]) {
    await writeFile(join(tools, `${command}.cmd`), `@ECHO OFF\r\n"%~dp0node.exe" "%~dp0node_modules\\npm\\bin\\${entry}.js" %*\r\n`);
  }
  const files = await inventory(tools);
  // Keep build tools compressed until self-change needs them. The running server already supplies Node.
  await cp(zip, join(folder, 'mingit.zip'));
  const npmZip = join(folder, 'npm.zip'); await rm(npmZip, { force: true });
  const compress = `Compress-Archive -LiteralPath ${[join(tools, 'node_modules'), join(tools, 'npm.cmd'), join(tools, 'npx.cmd')].map(literal).join(',')} -DestinationPath ${literal(npmZip)} -CompressionLevel Optimal`;
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(compress, 'utf16le').toString('base64')], { windowsHide: true });
  const npmBytes = await readFile(npmZip);
  const archives = [{ path: 'mingit.zip', target: 'git', bytes: git.bytes, hash: git.hash },
    { path: 'npm.zip', target: '', bytes: npmBytes.length, hash: createHash('sha256').update(npmBytes).digest('hex') }];
  await rm(join(folder, 'toolchain'), { recursive: true, force: true });
  await writeFile(join(folder, 'toolchain.json'), JSON.stringify({ version: 2, node: process.version, npm: JSON.parse(await readFile(join(npm, 'package.json'), 'utf8')).version,
    git: { version: '2.56.0.windows.1', ...git }, archives, files, bytes: files.reduce((sum, file) => sum + file.bytes, 0), packagedBytes: archives.reduce((sum, archive) => sum + archive.bytes, 0) }));
}
