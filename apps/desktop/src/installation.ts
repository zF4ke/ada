import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ManagementSettings } from '../../../packages/protocol/src/devices.ts';

export type Components = { client: boolean; server: boolean };
export type Installation = { version: 1; components: Components; startup: ManagementSettings; serverPaused?: boolean };
export const defaultInstallation: Installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false } };
function parseInstallation(text: string) {
  const value = JSON.parse(text) as Installation;
  if (value.version !== 1 || !value.components || !value.startup || ['client', 'server'].some(key => typeof value.components[key as keyof Components] !== 'boolean') || ['clientAtLogin', 'serverAtLogin'].some(key => typeof value.startup[key as keyof ManagementSettings] !== 'boolean') || value.serverPaused !== undefined && typeof value.serverPaused !== 'boolean') throw new Error('Ada installation settings are invalid.');
  return value;
}
export function readInstallationSync(directory: string): Installation {
  try { return parseInstallation(readFileSync(join(directory, 'installation.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return structuredClone(defaultInstallation); }
}
export async function readInstallation(directory: string): Promise<Installation> {
  try {
    return parseInstallation(await readFile(join(directory, 'installation.json'), 'utf8'));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return structuredClone(defaultInstallation); }
}
export async function writeInstallation(directory: string, value: Installation) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'installation.json'), temp = `${path}.${randomUUID()}.staging`;
  try { await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, path); }
  finally { await rm(temp, { force: true }); }
}
