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

export async function mainDesktopPage(desktop, url = 'ada://app/index.html', timeout = 30_000) {
  await desktop.firstWindow({ timeout });
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const page = desktop.windows().find(page => page.url() === url);
    if (page) return page;
    if (desktop.process().exitCode !== null) throw new Error('The disposable desktop exited before its main window loaded.');
    await new Promise(done => setTimeout(done, 50));
  }
  throw new Error(`The disposable desktop did not open ${url}.`);
}
