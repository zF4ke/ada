import { createConnection, createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';

export const managerLaunchPolicy = { focusTimeoutMs: 500, pollIntervalMs: 100, readyTimeoutMs: 20_000, maximumReplyCharacters: 16, identityHashCharacters: 24 };

async function managerAddress(directory: string) {
  const identity = createHash('sha256').update((await realpath(directory)).toLowerCase()).digest('hex').slice(0, managerLaunchPolicy.identityHashCharacters);
  return String.raw`\\.\pipe\ada-manager-window-${identity}`;
}

async function focusManager(address: string): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection(address);
    let reply = '';
    const finish = (ready: boolean) => { socket.destroy(); resolve(ready); };
    socket.setTimeout(managerLaunchPolicy.focusTimeoutMs, () => finish(false));
    socket.on('data', chunk => { reply += chunk; if (reply === 'ready\n') finish(true); else if (reply.length > managerLaunchPolicy.maximumReplyCharacters) finish(false); });
    socket.once('error', () => finish(false));
    socket.once('end', () => finish(reply === 'ready\n'));
  });
}

/** The acknowledgement means a loaded manager window has been shown, including an existing instance. */
export async function serveManagerWindow(directory: string, show: () => void) {
  const server = createServer(socket => {
    socket.on('error', () => {});
    try { show(); socket.end('ready\n'); } catch { socket.destroy(); }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); void managerAddress(directory).then(address => server.listen(address, resolve), reject); });
  return () => server.close();
}

export async function launchManagerWindow(options: { directory: string; executable: string; packaged: boolean; appPath: string; timeoutMs?: number }) {
  const address = await managerAddress(options.directory);
  if (await focusManager(address)) return;
  const environment: NodeJS.ProcessEnv = { ...process.env, ADA_DATA_DIR: options.directory };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(options.executable, [...(options.packaged ? [] : [join(options.appPath, 'main.cjs')]), '--ada-server-manager'], {
    detached: true, stdio: 'ignore', windowsHide: false, env: environment,
  });
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', () => reject(new Error('Ada Server manager could not start. Check that the desktop installation is available.'))); });
  child.unref();
  const deadline = Date.now() + (options.timeoutMs ?? managerLaunchPolicy.readyTimeoutMs);
  while (Date.now() < deadline) {
    if (await focusManager(address)) return;
    await new Promise(resolve => setTimeout(resolve, managerLaunchPolicy.pollIntervalMs));
  }
  throw new Error('Ada Server manager did not finish opening. Try opening Ada Server from the Start menu.');
}
