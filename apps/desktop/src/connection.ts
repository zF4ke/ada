import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { Connection } from '../../../packages/protocol/src/index.ts';

export async function readConnection(dataDirectory: string): Promise<Connection> {
  const value = JSON.parse(await readFile(join(dataDirectory, 'connection.json'), 'utf8')) as Connection;
  if (value.version !== 1 || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(value.token) || typeof value.instanceId !== 'string') throw new Error('Invalid server connection.');
  const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: AbortSignal.timeout(1500) });
  if (!response.ok || (await response.json() as { instanceId: string }).instanceId !== value.instanceId) throw new Error('Server unavailable.');
  return value;
}

export async function ensureServer(dataDirectory: string, nodePath: string, entryPath: string): Promise<Connection> {
  try { return await readConnection(dataDirectory); } catch { /* Start or join the coordinator. */ }
  const child = spawn(nodePath, [entryPath, dataDirectory], { detached: true, stdio: 'ignore', windowsHide: true });
  let startError: Error | undefined;
  child.on('error', error => { startError = error; });
  child.unref();
  for (let attempt = 0; attempt < 80; attempt++) {
    if (startError) throw startError;
    try { return await readConnection(dataDirectory); } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  throw new Error('Ada could not start its local server.');
}
