import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { verifiedDownload } from './bundle-development.mjs';

// Official Windows x64 release, including its published SHA-256 asset digest.
export const ripgrepRelease = {
  version: '15.2.0',
  url: 'https://github.com/BurntSushi/ripgrep/releases/download/15.2.0/ripgrep-15.2.0-x86_64-pc-windows-msvc.zip',
  hash: '71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5',
  bytes: 1789611,
};

export async function retainSearchArchive(server, { cache = resolve('artifacts/development'), release = ripgrepRelease, environment = process.env } = {}) {
  await mkdir(cache, { recursive: true });
  const name = `ripgrep-${release.hash}.zip`, archive = join(cache, name);
  const retained = [
    ...(environment.ADA_COMPOSITION_DEVELOPMENT ? [join(environment.ADA_COMPOSITION_DEVELOPMENT, name)] : []),
    ...(environment.ADA_DATA_DIR ? [join(environment.ADA_DATA_DIR, 'app/resources/development', name)] : []),
  ];
  const bytes = await verifiedDownload(release, archive, retained);
  const development = resolve(server, '../development');
  await mkdir(development, { recursive: true });
  await writeFile(join(development, name), bytes);
  return archive;
}

export async function bundleSearch(server) {
  const archive = await retainSearchArchive(server);
  const cache = dirname(archive);
  const temporary = await mkdtemp(join(cache, 'ripgrep-'));
  const destination = join(server, 'tools/ripgrep');
  const literal = value => `'${value.replaceAll("'", "''")}'`;
  try {
    const script = `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath ${literal(archive)} -DestinationPath ${literal(temporary)}`;
    // A PowerShell 7 parent passes its PSModulePath, which makes Windows PowerShell load an incompatible Archive module.
    const { PSModulePath: _inherited, ...environment } = process.env;
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, env: environment });
    await mkdir(destination, { recursive: true });
    const source = join(temporary, `ripgrep-${ripgrepRelease.version}-x86_64-pc-windows-msvc`);
    for (const file of ['rg.exe', 'COPYING', 'LICENSE-MIT', 'UNLICENSE']) await cp(join(source, file), join(destination, file));
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
