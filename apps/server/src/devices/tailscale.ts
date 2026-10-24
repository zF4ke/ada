import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { hostname } from 'node:os';
import type { DiscoveredDevice } from '../../../../packages/protocol/src/devices.ts';
const run = promisify(execFile);
export function tailscaleAddress(value: string) {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127;
}
export async function discoverTailscale(): Promise<{ name: string; host?: string; devices: DiscoveredDevice[] }> {
  const commands = process.platform === 'win32' ? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale.exe'] : ['tailscale'];
  for (const command of commands) try {
    const result = await run(command, ['status', '--json'], { windowsHide: true, timeout: 5000, maxBuffer: 4_000_000 });
    const status = JSON.parse(result.stdout) as { BackendState: string; Self?: { HostName: string; TailscaleIPs: string[] }; Peer?: Record<string, { HostName: string; TailscaleIPs: string[]; Online: boolean; OS: string }> };
    if (status.BackendState !== 'Running') return { name: hostname(), devices: [] };
    const host = status.Self?.TailscaleIPs.find(tailscaleAddress);
    return { name: status.Self?.HostName ?? hostname(), host, devices: Object.values(status.Peer ?? {}).flatMap(peer => {
      const address = peer.TailscaleIPs.find(tailscaleAddress); return address ? [{ name: peer.HostName, host: address, online: peer.Online, os: peer.OS }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name)) };
  } catch { /* Tailscale may be stopped or absent. The next poll can recover. */ }
  return { name: hostname(), devices: [] };
}
