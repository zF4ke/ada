import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { Connection } from '../../../packages/protocol/src/index.ts';
import { EngineState } from '../../server/src/self-change/engine-state.ts';
import { RuntimeReleases } from '../../server/src/self-change/releases.ts';
import { readInstallation } from './installation.ts';
import { assertHomeAvailable } from '../../server/src/home-availability.ts';

export async function readConnection(dataDirectory: string, signal?: AbortSignal): Promise<Connection> {
  const value = JSON.parse(await readFile(join(dataDirectory, 'connection.json'), 'utf8')) as Connection;
  if (value.version !== 1 || !Number.isInteger(value.port) || value.port < 1 || value.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(value.token) || typeof value.instanceId !== 'string') throw new Error('Invalid server connection.');
  const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1500)]) : AbortSignal.timeout(1500) });
  if (!response.ok || (await response.json() as { instanceId: string }).instanceId !== value.instanceId) throw new Error('Server unavailable.');
  return value;
}

export async function ensureServer(dataDirectory: string, nodePath: string, entryPath: string, signal?: AbortSignal): Promise<Connection> {
  signal?.throwIfAborted();
  await assertHomeAvailable(dataDirectory);
  const installation = await readInstallation(dataDirectory);
  if (!installation.components.server || installation.serverPaused) throw new Error('Ada Server is stopped. Start it from the server manager.');
  const engines = new EngineState(dataDirectory);
  const unfinished = (await engines.handoffs()).some(value => !['committed', 'failed'].includes(value.phase));
  if (!unfinished) { try { return await readConnection(dataDirectory, signal); } catch { /* Start or join the coordinator. */ } }
  signal?.throwIfAborted();
  const child = spawn(nodePath, [entryPath, dataDirectory], { detached: true, stdio: 'ignore', windowsHide: true });
  let startError: Error | undefined;
  child.on('error', error => { startError = error; });
  child.unref();
  const selectedStartup = Boolean((await engines.selection())?.current) || unfinished || Boolean((await new RuntimeReleases(dataDirectory).selection())?.current);
  for (let attempt = 0; attempt < (selectedStartup ? 1200 : 80); attempt++) {
    signal?.throwIfAborted();
    if (startError) throw startError;
    try { return await readConnection(dataDirectory, signal); } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  throw new Error('Ada could not start its local server.');
}
