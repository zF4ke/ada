import { readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Give self-change work a real source checkout without copying code into each task workspace. */
export async function sourceCheckout(directory: string, environment = process.env, cwd = process.cwd()): Promise<string | null> {
  const saved = await readFile(join(directory, 'source-checkout.json'), 'utf8').then(text => JSON.parse(text.replace(/^\uFEFF/, '')) as unknown)
    .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  const configured = saved && typeof saved === 'object' && 'path' in saved && typeof saved.path === 'string' ? saved.path : null;
  const personal = await readFile(join(directory, 'personal-source.json'), 'utf8').then(text => JSON.parse(text) as { checkout?: string })
    .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  for (const candidate of [environment.ADA_SOURCE_REPOSITORY, personal?.checkout, configured, cwd, join(directory, 'development', 'checkout')]) {
    if (!candidate) continue;
    try {
      const root = await realpath(candidate);
      const marker = await stat(join(root, '.git'));
      if (!marker.isDirectory() && !marker.isFile()) continue;
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { name?: string };
      if (manifest.name === 'ada') return root;
    } catch { /* Try the next source location. */ }
  }
  return null;
}
