import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { verifiedDownload } from './bundle-development.mjs';

// Official Windows x64 release, including its published SHA-256 asset digest.
export const ripgrepRelease = {
  version: '15.2.0',
  url: 'https://github.com/BurntSushi/ripgrep/releases/download/15.2.0/ripgrep-15.2.0-x86_64-pc-windows-msvc.zip',
  hash: '71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5',
  bytes: 1789611,
};

export async function bundleSearch(server) {
  const cache = resolve('artifacts/development');
  await mkdir(cache, { recursive: true });
  const archive = join(cache, `ripgrep-${ripgrepRelease.hash}.zip`);
  await verifiedDownload(ripgrepRelease, archive);
  const temporary = await mkdtemp(join(cache, 'ripgrep-'));
  const destination = join(server, 'tools/ripgrep');
  const literal = value => `'${value.replaceAll("'", "''")}'`;
  try {
    const script = `Expand-Archive -LiteralPath ${literal(archive)} -DestinationPath ${literal(temporary)}`;
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
    await mkdir(destination, { recursive: true });
    const source = join(temporary, `ripgrep-${ripgrepRelease.version}-x86_64-pc-windows-msvc`);
    for (const file of ['rg.exe', 'COPYING', 'LICENSE-MIT', 'UNLICENSE']) await cp(join(source, file), join(destination, file));
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
