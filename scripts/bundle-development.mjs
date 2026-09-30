import { cp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { bundleSource, inventory } from './bundle-source.mjs';

const run = promisify(execFile);
const git = { url: 'https://github.com/git-for-windows/git/releases/download/v2.56.0.windows.1/MinGit-2.56.0-64-bit.zip',
  hash: '064b440ff870ed5198527e8f3a92cdf5bd2fd0fedf5e718af95e3fdaddeff718', bytes: 39602073 };

export async function bundleDevelopment(app) {
  const folder = join(app, 'resources/development'); await mkdir(folder, { recursive: true });
  const commit = (await run('git', ['rev-parse', 'HEAD'], { windowsHide: true })).stdout.trim();
  await bundleSource(process.cwd(), commit, join(folder, 'source'), { allowDirty: true });
  const cache = resolve('artifacts/development'), zip = join(cache, 'mingit.zip'); await mkdir(cache, { recursive: true });
  if (!await stat(zip).then(() => true, () => false)) {
    const response = await fetch(git.url); if (!response.ok) throw new Error(`Git download failed: HTTP ${response.status}`);
    await writeFile(zip, Buffer.from(await response.arrayBuffer()));
  }
  const bytes = await readFile(zip);
  if (bytes.length !== git.bytes || createHash('sha256').update(bytes).digest('hex') !== git.hash) {
    await rm(zip, { force: true }); throw new Error('Git download differs from the official release digest.');
  }
  const tools = join(cache, 'toolchain'); await rm(tools, { recursive: true, force: true }); await mkdir(tools, { recursive: true });
  const literal = value => `'${value.replaceAll("'", "''")}'`;
  const extract = `Expand-Archive -LiteralPath ${literal(zip)} -DestinationPath ${literal(join(tools, 'git'))}`;
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(extract, 'utf16le').toString('base64')], { windowsHide: true });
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
