import { resolve } from 'node:path';
import { stat } from 'node:fs/promises';

export async function requireDesktopEntry(root = process.cwd()) {
  const entry = resolve(root, 'dist/desktop/main.cjs');
  const metadata = await stat(entry).catch(error => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw new Error(`Desktop build entry cannot be read: ${entry}`, { cause: error });
  });
  if (!metadata?.isFile()) throw new Error(`Desktop build entry is missing: ${entry}. Run npm run build from ${resolve(root)} before launching this UI check.`);
  return entry;
}
