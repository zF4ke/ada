import { join } from 'node:path';
import type { Connection } from '../../../packages/protocol/src/index.ts';
import { startLocalServer } from './server-startup.ts';
import { readStoredFile } from '../../../packages/security/src/files.ts';

export async function readConnection(dataDirectory: string, signal?: AbortSignal): Promise<Connection> {
  const value = JSON.parse((await readStoredFile(join(dataDirectory, 'connection.json'))).toString('utf8')) as Connection;
  if (value.version !== 1 || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(value.token) || typeof value.instanceId !== 'string') throw new Error('Invalid server connection.');
  const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1500)]) : AbortSignal.timeout(1500) });
  if (!response.ok || (await response.json() as { instanceId: string }).instanceId !== value.instanceId) throw new Error('Server unavailable.');
  return value;
}

export async function ensureServer(dataDirectory: string, nodePath: string, entryPath: string, signal?: AbortSignal): Promise<Connection> {
  return startLocalServer(dataDirectory, nodePath, entryPath, () => readConnection(dataDirectory), signal);
}
