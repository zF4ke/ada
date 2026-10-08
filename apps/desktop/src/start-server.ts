import { app } from 'electron';
import { join } from 'node:path';
import { ensureServer } from './connection.ts';
import { readInstallation } from './installation.ts';

/** Login starts the independent coordinator without loading the manager interface or its updates. */
export async function startBackgroundServer(directory: string) {
  await app.whenReady();
  try {
    const installation = await readInstallation(directory);
    if (installation.components.server && !installation.serverPaused) {
      const runtime = app.isPackaged ? join(process.resourcesPath, 'server') : join(__dirname, '..', 'server');
      const node = app.isPackaged ? join(runtime, 'node.exe') : process.env.ADA_NODE_PATH;
      if (!node) throw new Error('Use npm start to select the development Node runtime.');
      await ensureServer(directory, node, join(runtime, 'main.cjs'));
    }
    app.quit();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Ada Server startup failed.');
    app.exit(1);
  }
}
