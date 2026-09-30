import { app } from 'electron';
import { join } from 'node:path';
import { openServerManager } from './server-manager.ts';

const directory = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
export const desktopReady = openServerManager(directory, process.argv.includes('--ada-server-start'));
export async function restartDesktop() { app.relaunch(); app.quit(); }
