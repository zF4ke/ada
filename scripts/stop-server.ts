import { join } from 'node:path';
import { readStoredFile } from '../packages/security/src/files.ts';
import { waitForServerExit } from '../packages/protocol/src/shutdown.ts';

// Graceful local server shutdown for version updates. Never kills: if the
// recorded server does not answer with its own token, this refuses and exits 1.
// Usage: node stop-server.cjs [dataDirectory]
const dataDirectory = process.argv[2] ?? join(process.env.LOCALAPPDATA ?? '', 'Ada');

function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
}

async function call(port: number, token: string, path: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404 && path === '/v1/shutdown') {
    const error = new Error('An older Ada server cannot shut down through Setup.');
    Object.assign(error, { exitCode: 20 });
    throw error;
  }
  if (!response.ok) throw new Error(`Server answered ${response.status} on ${path}.`);
  return response.json() as Promise<unknown>;
}

async function main() {
  let record: { port?: unknown; token?: unknown; pid?: unknown; instanceId?: unknown };
  try {
    record = JSON.parse((await readStoredFile(join(dataDirectory, 'connection.json'))).toString('utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') { console.log('No server record. Nothing is running.'); return; }
    throw error;
  }
  const { port, token, pid, instanceId } = record;
  if (!Number.isInteger(port) || typeof token !== 'string' || !Number.isInteger(pid) || typeof instanceId !== 'string') throw new Error('The server record is invalid. Refusing to act on it.');
  if (!alive(pid as number)) { console.log('The recorded server process is gone. Nothing is running.'); return; }
  let health: { instanceId?: unknown };
  try {
    health = await call(port as number, token as string, '/v1/health') as { instanceId?: unknown };
  } catch {
    throw new Error('The recorded server is not answering. Close Ada and retry. Refusing to stop an unknown process.');
  }
  if (health.instanceId !== instanceId) throw new Error('The answering server is not the recorded one. Refusing to stop it.');
  const stopped = await call(port as number, token as string, '/v1/shutdown', { confirm: true }) as { stopping?: unknown };
  if (stopped.stopping !== true) throw new Error('The server refused the shutdown.');
  if(await waitForServerExit(()=>alive(pid as number),undefined,()=>console.log('Waiting for Ada to finish closing safely...'))){console.log('Server stopped.');return;}
  throw new Error('The server accepted the shutdown but is still running.');
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = (error as { exitCode?: number }).exitCode ?? 1; });
