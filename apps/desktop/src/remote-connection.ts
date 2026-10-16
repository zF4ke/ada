import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import type { Connection } from '../../../packages/protocol/src/index.ts';
import type { DatabaseUsage, DeviceIdentity, DevicesCommand, DevicesState, KnowledgeCounts } from '../../../packages/protocol/src/devices.ts';
import { decodeInvitation } from '../../server/src/devices/service.ts';
import { discoverTailscale, tailscaleAddress } from '../../server/src/devices/tailscale.ts';
import { buildIdentity } from '../../server/src/build-identity.ts';

type Profile = { version: 1; id: string; enabled: boolean; server?: DeviceIdentity; token?: string; lastSeen?: string };
const emptyKnowledge: KnowledgeCounts = { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 };
export class RemoteConnection {
  constructor(private directory: string) {}
  async needsSetup() { return !(await this.profile()).server; }
  private async profile() {
    try {
      const value = JSON.parse(await readFile(join(this.directory, 'client-server.json'), 'utf8')) as Profile;
      if (value.version !== 1 || typeof value.id !== 'string' || typeof value.enabled !== 'boolean' || value.server && (!tailscaleAddress(value.server.host) || !Number.isInteger(value.server.port) || value.server.port < 1 || value.server.port > 65535 || !/^[a-f0-9]{64}$/.test(value.token ?? ''))) throw new Error('The server connection settings are invalid.');
      return value;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; const value: Profile = { version: 1, id: randomUUID(), enabled: true }; await this.save(value); return value; }
  }
  private async save(value: Profile) {
    await mkdir(this.directory, { recursive: true });
    const path = join(this.directory, 'client-server.json'), temp = `${path}.${randomUUID()}.staging`;
    try { await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, path); } finally { await rm(temp, { force: true }); }
  }
  async connect(signal?: AbortSignal): Promise<Connection> {
    const profile = await this.profile();
    if (!profile.enabled || !profile.server) throw new Error('Open Devices to connect this client to an Ada server.');
    const response = await fetch(`http://${profile.server.host}:${profile.server.port}/v1/health`, { headers: { Authorization: `Bearer ${profile.token}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : AbortSignal.timeout(4000), redirect: 'error' });
    if (!response.ok) throw new Error('The selected Ada server is unavailable. Reconnecting automatically.');
    const health = await response.json() as { instanceId: string };
    if (typeof health.instanceId !== 'string') throw new Error('The server returned an invalid connection.');
    return { version: 1, host: profile.server.host, port: profile.server.port, token: profile.token!, instanceId: health.instanceId, pid: 0 };
  }
  async state(): Promise<DevicesState> {
    const [profile, network] = await Promise.all([this.profile(), discoverTailscale()]);
    let knowledge = emptyKnowledge, online = false, database: DatabaseUsage | null = null;
    if (profile.server && profile.enabled) {
      try {
        const response = await fetch(`http://${profile.server.host}:${profile.server.port}/summary`, { headers: { Authorization: `Bearer ${profile.token}` }, signal: AbortSignal.timeout(2500), redirect: 'error' });
        if (response.ok) { const value = await response.json() as { device: DeviceIdentity; knowledge: KnowledgeCounts; database?: DatabaseUsage | null }; if (value.device.id !== profile.server.id) throw new Error('A different server answered.'); knowledge = value.knowledge; database = value.database ?? null; online = true; }
      } catch { /* Keep the remembered server visible while it is offline. */ }
    }
    return { local: { id: profile.id, name: network.name, host: network.host ?? '', port: 0, role: 'client', version: buildIdentity.version }, enabled: profile.enabled, listening: online, tailscale: Boolean(network.host), knowledge, database, conflicts: [],
      peers: profile.server ? [{ ...profile.server, enabled: profile.enabled, intervalSeconds: 60, state: online ? 'ready' : profile.enabled ? 'offline' : 'paused', knowledge, ...(online ? { lastSeen: new Date().toISOString() } : {}) }] : [], discovered: network.devices.filter(device => device.host !== profile.server?.host) };
  }
  async command(command: DevicesCommand) {
    const profile = await this.profile();
    if (command.action === 'pair') {
      const invitation = decodeInvitation(command.code), network = await discoverTailscale();
      if (!network.host) throw new Error('Connect Tailscale on this PC first.');
      const device: DeviceIdentity = { id: profile.id, name: network.name, host: network.host, port: 0, role: 'client', version: buildIdentity.version };
      const response = await fetch(`http://${invitation.device.host}:${invitation.device.port}/pair`, { method: 'POST', headers: { Authorization: `Bearer ${invitation.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ device, incoming: randomBytes(32).toString('hex') }), signal: AbortSignal.timeout(15_000), redirect: 'error' });
      if (!response.ok) throw new Error('Could not connect. Create a new code on the server and check Tailscale access.');
      const value = await response.json() as { device: DeviceIdentity; token: string };
      if (value.device.id !== invitation.device.id || value.device.host !== invitation.device.host || value.device.port !== invitation.device.port || !/^[a-f0-9]{64}$/.test(value.token)) throw new Error('The connection did not match the selected server.');
      await this.save({ ...profile, server: value.device, token: value.token, enabled: true });
    } else if (command.action === 'remove') await this.save({ version: 1, id: profile.id, enabled: true });
    else if (command.action === 'enable') { if (typeof command.enabled !== 'boolean') throw new Error('Invalid connection setting.'); await this.save({ ...profile, enabled: command.enabled }); }
    else if (!['sync', 'refresh'].includes(command.action)) throw new Error('Manage synchronization on an Ada server.');
    return this.state();
  }
}
