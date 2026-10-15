import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';

const maximumBytes = 512_000;
const candidates = ['favicon.svg', 'favicon.ico', 'favicon.png', 'public/favicon.svg', 'public/favicon.ico', 'public/favicon.png',
  'app/icon.svg', 'app/icon.png', 'app/icon.ico', 'src/app/icon.svg', 'src/app/icon.png', 'assets/icon.svg', 'assets/icon.png',
  'assets/icon.ico', 'assets/logo.svg', 'assets/logo.png', 'build/icon.png', 'build/icon.ico'];
const mediaTypes: Record<string, string> = { '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

export async function readProjectIcon(sourceRoot: string | null): Promise<string | undefined> {
  if (!sourceRoot) return;
  let root: string;
  try { root = await realpath(sourceRoot); } catch { return; }
  async function localFile(path: string, limit: number) {
    if (isAbsolute(path) || path.includes('\0')) return;
    try {
      const target = await realpath(resolve(root, path)), within = relative(root, target);
      if (within === '..' || within.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) || isAbsolute(within)) return;
      const info = await stat(target);
      if (!info.isFile() || info.size > limit) return;
      const bytes = await readFile(target);
      return bytes.length <= limit ? bytes : undefined;
    } catch { return; }
  }
  const paths: string[] = [];
  const metadata = await localFile('package.json', 128_000);
  if (metadata) {
    try {
      const config = JSON.parse(metadata.toString('utf8'));
      for (const icon of [config.build?.win?.icon, config.build?.icon]) if (typeof icon === 'string') paths.push(icon);
    } catch { /* Common paths still work when metadata cannot be read. */ }
  }
  for (const path of ['index.html', 'public/index.html', 'src/index.html']) {
    const html = await localFile(path, 128_000);
    const href = html?.toString('utf8').match(/<link\b(?=[^>]*\brel=["'](?:icon|shortcut icon)["'])(?=[^>]*\bhref=["']([^"'?#]+))[^>]*>/i)?.[1];
    if (href && !/^(?:[a-z]+:|\/\/)/i.test(href)) paths.push(join('public', href.replace(/^\//, '')), href.replace(/^\//, ''));
  }
  for (const path of [...new Set([...paths, ...candidates])]) {
    const mediaType = mediaTypes[extname(path).toLowerCase()];
    if (!mediaType) continue;
    const bytes = await localFile(path, maximumBytes);
    if (bytes?.length) return `data:${mediaType};base64,${bytes.toString('base64')}`;
  }
}
