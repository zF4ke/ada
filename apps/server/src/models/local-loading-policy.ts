import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { normalizeLocalEndpoint } from './local-discovery.ts';

export type LocalLoadingPolicy = (baseUrl: string, signal: AbortSignal) => Promise<boolean>;
export const localLoadingPolicy = { maximumConfigBytes: 65_536 } as const;

/** A saved setting is only evidence of the local runtime's policy; it is not an atomic server lease. */
export function automaticLoadingDisabled(value: unknown, baseUrl: string): boolean {
  const endpoint = new URL(normalizeLocalEndpoint(baseUrl));
  const configuration = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return configuration.justInTimeModelLoading === false && Number.isSafeInteger(configuration.port) && configuration.port === Number(endpoint.port || 80);
}

/** Read only: Ada never turns JIT on or off, starts the runtime, or loads a model. */
export const readLmStudioLoadingPolicy: LocalLoadingPolicy = async (baseUrl, signal) => {
  signal.throwIfAborted();
  const path = join(homedir(), '.lmstudio', '.internal', 'http-server-config.json');
  try {
    if ((await stat(path)).size > localLoadingPolicy.maximumConfigBytes) return false;
    const text = await readFile(path, { encoding: 'utf8', signal });
    signal.throwIfAborted();
    return Buffer.byteLength(text) <= localLoadingPolicy.maximumConfigBytes && automaticLoadingDisabled(JSON.parse(text), baseUrl);
  } catch { signal.throwIfAborted(); return false; }
};
