import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { requireDesktopEntry } from './desktop-preflight.mjs';
await requireDesktopEntry();
const require = createRequire(import.meta.url);
const child = spawn(require('electron'), ['dist/desktop/main.cjs'], {
  stdio: 'inherit', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ADA_NODE_PATH: process.execPath },
});
child.on('exit', code => process.exit(code ?? 1));
