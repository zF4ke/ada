import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Persistence } from '../persistence.ts';
import type { DeviceIdentity, DevicesState, DevicesCommand, SyncPeer, KnowledgeCounts, DeviceRole } from '../../../../packages/protocol/src/devices.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { discoverTailscale, tailscaleAddress } from './tailscale.ts';
import { fileIdentity, download, readStream, storedStream } from './files.ts';
import { buildIdentity } from '../build-identity.ts';
import { persistenceDetail } from '../persistence.ts';
import { databaseUsage } from './storage.ts';
import { loadProtectedJson, saveProtectedJson } from '../security/protected-json.ts';

export const devicePort = 43127;
export type DevicesOptions = { role?: DeviceRole; discover?: typeof discoverTailscale; allowLoopback?: boolean; port?: number; tickMs?: number; stage?: (operation: () => Promise<void>) => Promise<void> };
type Peer = DeviceIdentity & { incoming: string; outgoing: string; enabled: boolean; intervalSeconds: number;
  lastSeen?: string; lastSynced?: string; remoteSequence?: number; knowledge?: KnowledgeCounts; received?: number };
type Configuration = { version: 1; id: string; enabled: boolean; port: number; peers: Peer[] };
type Invitation = { protocol: 1; device: DeviceIdentity; token: string; expires: number };
const secret = () => randomBytes(32).toString('hex');
const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const identityValid = (value: DeviceIdentity) => value && /^[a-f0-9-]{36}$/.test(value.id) && typeof value.name === 'string' && value.name.length > 0 && value.name.length < 256 &&
  typeof value.host === 'string' && Number.isInteger(value.port) && value.port >= 0 && value.port <= 65535 && ['client', 'server', 'client-server'].includes(value.role) && typeof value.version === 'string';
const answer = (response: ServerResponse, status: number, value: unknown) => { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(value)); };
async function body(request: IncomingMessage) {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of request) { bytes += chunk.length; if (bytes > 32_000) throw new Error('Device request is too large.'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
export function decodeInvitation(code: string): Invitation {
  if (typeof code !== 'string' || !code.startsWith('ada1:') || code.length > 4096) throw new Error('Paste the connection code from the other Ada server.');
  const value = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString('utf8')) as Invitation;
  if (value.protocol !== 1 || !identityValid(value.device) || !tailscaleAddress(value.device.host) || !/^[a-f0-9]{64}$/.test(value.token) || !Number.isFinite(value.expires) || value.expires <= Date.now()) throw new Error('This connection code is invalid or expired. Create a new one on the other server.');
  return value;
}

/** Owns pairing, transfer scheduling, retry state, and the Tailscale-only management listener. */
export class Devices {
  private config!: Configuration;
  private network: Awaited<ReturnType<typeof discoverTailscale>> = { name: 'This PC', devices: [] };
  private server?: Server;
  private address = '';
  private invitation?: Invitation;
  private lifetime = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private running = new Map<string, Promise<void>>();
  private cancellations = new Map<string, AbortController>();
  private incomingPaths = new Map<string, string>();
  private exports = new Set<AbortController>();
  private connectedClients = new Map<string, number>();
  private states = new Map<string, { state: SyncPeer['state']; error?: string; next: number }>();
  private tickRunning?: Promise<void>;
  private configWrites = Promise.resolve();
  private error?: string;
  private readonly temporary: string;
  constructor(private readonly directory: string, private readonly persistence: Persistence,
    private readonly merge: (path: string, signal?: AbortSignal, secret?: string) => Promise<{ added: number; conflicts: number }>,
    private readonly proxy: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
    private readonly busy: () => boolean,
    private readonly options: DevicesOptions = {}) {
    this.temporary = join(directory, 'device-transfers');
  }
  private validHost(host: string) { return tailscaleAddress(host) || Boolean(this.options.allowLoopback && host === '127.0.0.1'); }
  private identity(): DeviceIdentity { return { id: this.config.id, name: this.network.name, host: this.address || this.network.host || '', port: this.config.port,
    role: this.options.role ?? 'client-server', version: buildIdentity.version }; }
  private async save() {
    const value = structuredClone(this.config);
    const operation = this.configWrites.then(async () => {
      await saveProtectedJson(join(this.directory, 'devices.json'), value);
    });
    this.configWrites = operation.catch(() => {}); await operation;
  }
  async initialize() {
    await mkdir(this.temporary, { recursive: true });
    for (const entry of await readdir(this.temporary, { withFileTypes: true })) if (entry.isFile() && /^[a-f0-9-]{36}\.(?:(?:incoming|outgoing)\.sqlite|asset)$/.test(entry.name)) await rm(join(this.temporary, entry.name), { force: true });
    const validate = (input: unknown) => {
      const value = input as Configuration;
      if (!value || value.version !== 1 || !/^[a-f0-9-]{36}$/.test(value.id) || typeof value.enabled !== 'boolean' || !Number.isInteger(value.port) || value.port < 0 || value.port > 65535 || !Array.isArray(value.peers) || value.peers.some(peer => !identityValid(peer) || !this.validHost(peer.host) || !/^[a-f0-9]{64}$/.test(peer.incoming) || !/^[a-f0-9]{64}$/.test(peer.outgoing))) throw new Error('Ada device configuration is invalid.');
      return value;
    };
    try { this.config = await loadProtectedJson(join(this.directory, 'devices.json'), validate); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; this.config = { version: 1, id: randomUUID(), enabled: true, port: this.options.port ?? devicePort, peers: [] }; await this.save(); }
    await this.tick();
    this.timer = setInterval(() => { void this.tick(); }, this.options.tickMs ?? 10_000); this.timer.unref();
  }
  private tick() {
    if (this.tickRunning) return this.tickRunning;
    this.tickRunning = this.poll().catch(error => { this.error = persistenceDetail(error, 'Could not check connected devices.'); }).finally(() => { this.tickRunning = undefined; });
    return this.tickRunning;
  }
  private async poll() {
    if (this.lifetime.signal.aborted) return;
    this.network = await (this.options.discover ?? discoverTailscale)();
    const host = this.config.enabled && this.network.host && this.validHost(this.network.host) ? this.network.host : '';
    if (host !== this.address || !this.server && host) {
      await this.stopListener();
      if (host) {
        const server = createServer((request, response) => { void this.handle(request, response); });
        server.requestTimeout = 30_000; server.on('error', error => { this.error = error.message; });
        try {
          await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(this.config.port, host, resolve); });
          this.server = server; this.address = host; this.config.port = (server.address() as import('node:net').AddressInfo).port; this.error = undefined; await this.save();
        } catch { server.close(); this.error = 'The device listener could not start. Check Tailscale and whether another Ada server uses this port.'; }
      }
    }
    if (!this.server || this.busy()) return;
    for (const peer of this.config.peers) if (peer.enabled && peer.role !== 'client' && (this.states.get(peer.id)?.next ?? 0) <= Date.now()) this.startSync(peer);
  }
  private async stopListener() {
    const server = this.server; this.server = undefined; this.address = '';
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }
  async state(): Promise<DevicesState> {
    return { local: this.identity(), enabled: this.config.enabled, listening: Boolean(this.server), tailscale: Boolean(this.network.host), ...(this.error ? { error: this.error } : {}),
      knowledge: await this.persistence.transfer('summary'), database: await databaseUsage(this.persistence.databasePath), conflicts: await this.persistence.transfer('conflicts'),
      peers: this.config.peers.map(({ incoming: _incoming, outgoing: _outgoing, remoteSequence: _sequence, ...peer }) => {
        const state = this.states.get(peer.id);
        return { ...peer, state: peer.role === 'client' ? (this.connectedClients.get(peer.id) ?? 0) > 0 || peer.lastSeen && Date.now() - Date.parse(peer.lastSeen) < 60_000 ? 'ready' : 'offline' : !peer.enabled || !this.config.enabled ? 'paused' : state?.state ?? 'offline', ...(state?.error && peer.enabled && this.config.enabled ? { error: state.error } : {}), ...(state?.next ? { nextSync: new Date(state.next).toISOString() } : {}) };
      }), discovered: this.network.devices.filter(device => !this.config.peers.some(peer => peer.host === device.host)) };
  }
  async command(command: DevicesCommand) {
    if (!command || typeof command !== 'object') throw new Error('Invalid device command.');
    if (command.action === 'refresh') {
      this.network = await (this.options.discover ?? discoverTailscale)();
    } else if (command.action === 'enable') {
      if (typeof command.enabled !== 'boolean') throw new Error('Choose whether device connections are enabled.');
      this.config.enabled = command.enabled; await this.save(); await this.tick();
      if (!command.enabled) for (const controller of this.cancellations.values()) controller.abort();
    } else if (command.action === 'invite') {
      if (!this.server) throw new Error('Connect Tailscale and enable device connections first.');
      this.invitation = { protocol: 1, device: this.identity(), token: secret(), expires: Date.now() + 10 * 60_000 };
      return { code: `ada1:${Buffer.from(JSON.stringify(this.invitation)).toString('base64url')}` };
    } else if (command.action === 'pair') {
      if (!this.server) throw new Error('Connect Tailscale and enable device connections first.');
      const invitation = this.options.allowLoopback ? JSON.parse(Buffer.from(command.code.slice(5), 'base64url').toString('utf8')) as Invitation : decodeInvitation(command.code);
      if (!identityValid(invitation.device) || !this.validHost(invitation.device.host) || invitation.device.id === this.config.id) throw new Error('Choose another Ada server.');
      const incoming = secret();
      const response = await fetch(`http://${invitation.device.host}:${invitation.device.port}/pair`, { method: 'POST', headers: { Authorization: `Bearer ${invitation.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: this.identity(), incoming }), signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(15_000)]), redirect: 'error' });
      if (!response.ok) throw new Error('Could not pair with that server. Check the connection code and Tailscale access.');
      const joined = await response.json() as { device: DeviceIdentity; token: string };
      if (joined.device.id !== invitation.device.id || !/^[a-f0-9]{64}$/.test(joined.token)) throw new Error('The other server returned an invalid identity.');
      this.remember({ ...joined.device, incoming, outgoing: joined.token, enabled: true, intervalSeconds: 60 }); await this.save(); this.startSync(this.config.peers.find(peer => peer.id === joined.device.id)!);
    } else if (command.action === 'configure') {
      const peer = this.requirePeer(command.id);
      if (typeof command.enabled !== 'boolean' || !Number.isInteger(command.intervalSeconds) || command.intervalSeconds < 10 || command.intervalSeconds > 86400) throw new Error('Choose a sync interval from 10 seconds to 24 hours.');
      peer.enabled = command.enabled; peer.intervalSeconds = command.intervalSeconds; this.states.delete(peer.id); await this.save();
      if (!command.enabled) this.cancellations.get(peer.id)?.abort();
    } else if (command.action === 'remove') {
      this.requirePeer(command.id); this.cancellations.get(command.id)?.abort(); this.config.peers = this.config.peers.filter(peer => peer.id !== command.id); await this.save();
    } else if (command.action === 'sync') {
      if (!this.server) throw new Error('Device connections are disabled or Tailscale is unavailable.');
      if (command.ids !== undefined && (!Array.isArray(command.ids) || !command.ids.length || command.ids.length > this.config.peers.length || command.id !== undefined || command.ids.some(id => typeof id !== 'string') || new Set(command.ids).size !== command.ids.length)) throw new Error('Choose the paired servers to sync.');
      const peers = command.ids ? command.ids.map(id => this.requirePeer(id)) : command.id ? [this.requirePeer(command.id)] : this.config.peers;
      for (const peer of peers.filter(peer => peer.role !== 'client')) this.startSync(peer, true);
    } else if (command.action === 'resolve') { await this.persistence.transfer('resolve', command.recordId, command.revisionId); }
    else throw new Error('Unknown device command.');
    return this.state();
  }
  private requirePeer(id: string) { const peer = this.config.peers.find(peer => peer.id === id); if (!peer) throw new Error('This device is no longer connected.'); return peer; }
  private remember(peer: Peer) { this.config.peers = [...this.config.peers.filter(item => item.id !== peer.id), peer]; }
  private startSync(peer: Peer, force = false) {
    if (this.running.has(peer.id) || this.busy() || !this.config.enabled || !force && !peer.enabled) return;
    this.states.set(peer.id, { state: 'syncing', next: Date.now() + peer.intervalSeconds * 1000 });
    const controller = new AbortController(); this.cancellations.set(peer.id, controller);
    const promise = this.synchronize(peer, controller.signal, force).then(() => { if (this.config.peers.includes(peer)) this.states.set(peer.id, { state: 'ready', next: Date.now() + peer.intervalSeconds * 1000 }); })
      .catch(error => { if (!this.lifetime.signal.aborted) this.states.set(peer.id, { state: error instanceof TypeError || error instanceof DOMException ? 'offline' : 'error', error: persistenceDetail(error, 'The other server is unavailable. Ada will retry.'), next: Date.now() + Math.min(peer.intervalSeconds, 30) * 1000 }); })
      .finally(() => { this.running.delete(peer.id); this.cancellations.delete(peer.id); });
    this.running.set(peer.id, promise);
  }
  async whenIdle() { await Promise.all([...this.running.values()]); }
  async interruptTransfers(exceptPath?: string) {
    const pending: Promise<void>[] = [];
    for (const [id, controller] of this.cancellations) if (!exceptPath || this.incomingPaths.get(id) !== exceptPath) { controller.abort(); const running = this.running.get(id); if (running) pending.push(running); }
    for (const controller of this.exports) controller.abort();
    await Promise.all(pending);
    while (this.exports.size) await new Promise(resolve => setTimeout(resolve, 10));
  }
  private async synchronize(peer: Peer, cancellation: AbortSignal, force: boolean) {
    const signal = AbortSignal.any([this.lifetime.signal, cancellation, AbortSignal.timeout(10 * 60_000)]), endpoint = `http://${peer.host}:${peer.port}`;
    const request = (path: string) => fetch(`${endpoint}${path}`, { headers: { Authorization: `Bearer ${peer.outgoing}` }, signal, redirect: 'error' });
    const response = await request('/summary');
    if (!response.ok) throw new Error(response.status === 401 ? 'This server is no longer paired. Connect it again.' : 'The other server is busy. Ada will retry.');
    const summary = await response.json() as { device: DeviceIdentity; knowledge: KnowledgeCounts };
    if (summary.device.id !== peer.id || !Number.isSafeInteger(summary.knowledge?.sequence) || summary.knowledge.sequence < 0) throw new Error('The other server has changed identity. Pair it again.');
    peer.lastSeen = new Date().toISOString(); peer.knowledge = summary.knowledge;
    if (peer.remoteSequence === summary.knowledge.sequence) { peer.lastSynced = peer.lastSeen; await this.save(); return; }
    const path = join(this.temporary, `${randomUUID()}.incoming.sqlite`);
    this.incomingPaths.set(peer.id, path);
    try {
      const snapshot = await request('/snapshot');
      if (snapshot.headers.get('x-ada-encryption') !== 'peer-v1') throw new Error('Update both Ada servers before syncing encrypted knowledge.');
      const sequence = Number(snapshot.headers.get('x-ada-sequence')), expected = snapshot.headers.get('x-ada-hash') ?? '';
      if (!Number.isSafeInteger(sequence) || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('The knowledge transfer has no verified identity.');
      await download(snapshot, path, 256 * 1024 * 1024, signal, expected);
      const plan = await this.persistence.transfer('inspectSnapshot', path, peer.outgoing);
      const assets = new KnowledgeAssets(this.directory, this.persistence);
      for (const file of plan.assets) {
        let present = false;
        try { const local = await assets.openVerified(file.hash, file.bytes, signal); await local.close(); present = true; } catch { /* Download only missing verified files. */ }
        if (!present) {
          const temporary = join(this.temporary, `${randomUUID()}.asset`);
          try {
            const received = await download(await request(`/asset?hash=${file.hash}`), temporary, file.bytes, signal, file.hash, true);
            if (received !== file.bytes) throw new Error('The attached file was truncated.');
            const stage = async () => {
              signal.throwIfAborted();
              if (!(await this.persistence.transfer('inspectSnapshot', path, peer.outgoing)).assets.some(current => current.hash === file.hash)) return;
              signal.throwIfAborted();
              const staged = file.bytes ? await assets.stageFile(temporary, signal) : await assets.stage(Buffer.alloc(0));
              if (staged.hash !== file.hash || staged.bytes !== file.bytes) throw new Error('The attached file failed verification.');
            };
            await (this.options.stage ? this.options.stage(stage) : stage());
          } finally { await rm(temporary, { force: true }); }
        }
      }
      signal.throwIfAborted();
      if (!this.config.peers.includes(peer) || !this.config.enabled || !force && !peer.enabled) return;
      const result = await this.merge(path, signal, peer.outgoing); peer.received = (peer.received ?? 0) + result.added; peer.remoteSequence = sequence;
      peer.lastSynced = new Date().toISOString(); await this.save();
    } finally { this.incomingPaths.delete(peer.id); await rm(path, { force: true }); }
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    const address = request.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
    if (!this.validHost(address) || request.headers.origin) { answer(response, 403, { error: 'Tailscale connections only.' }); return; }
    const authorization = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
    try {
      const url = new URL(request.url ?? '/', 'http://ada.local');
      if (url.pathname === '/identify' && request.method === 'GET') { answer(response, 200, this.identity()); return; }
      if (url.pathname === '/pair' && request.method === 'POST') {
        if (!this.invitation || this.invitation.expires < Date.now() || !equal(authorization, this.invitation.token)) { answer(response, 401, { error: 'The connection code expired.' }); return; }
        const value = await body(request) as { device: DeviceIdentity; incoming: string };
        if (!identityValid(value.device) || !this.validHost(value.device.host) || value.device.host !== address || value.device.id === this.config.id || !/^[a-f0-9]{64}$/.test(value.incoming)) throw new Error('Invalid device pairing.');
        const incoming = secret();
        const peer: Peer = { ...value.device, incoming, outgoing: value.incoming, enabled: value.device.role !== 'client', intervalSeconds: 60 };
        this.remember(peer); await this.save(); this.invitation = undefined;
        answer(response, 200, { device: this.identity(), token: incoming });
        return;
      }
      const peer = this.config.peers.find(peer => peer.host === address && equal(authorization, peer.incoming));
      if (!peer) { answer(response, 401, { error: 'Pair this device first.' }); return; }
      peer.lastSeen = new Date().toISOString();
      if (url.pathname.startsWith('/v1/')) {
        this.connectedClients.set(peer.id, (this.connectedClients.get(peer.id) ?? 0) + 1);
        try { await this.proxy(request, response); }
        finally { const remaining = (this.connectedClients.get(peer.id) ?? 1) - 1; if (remaining) this.connectedClients.set(peer.id, remaining); else this.connectedClients.delete(peer.id); }
        return;
      }
      if (this.busy()) { answer(response, 503, { error: 'The server is finishing maintenance.' }); return; }
      if (url.pathname === '/summary' && request.method === 'GET') { answer(response, 200, { device: this.identity(), knowledge: await this.persistence.transfer('summary'), database: await databaseUsage(this.persistence.databasePath) }); return; }
      if (url.pathname === '/snapshot' && request.method === 'GET') {
        const path = join(this.temporary, `${randomUUID()}.outgoing.sqlite`);
        const controller = new AbortController(); this.exports.add(controller);
        const signal = AbortSignal.any([this.lifetime.signal, controller.signal]);
        try {
          const summary = await this.persistence.transfer('writeSnapshot', path, peer.incoming), file = await fileIdentity(path, signal);
          response.writeHead(200, { 'Content-Type': 'application/vnd.ada.knowledge', 'Content-Length': file.bytes, 'X-Ada-Hash': file.hash, 'X-Ada-Sequence': summary.sequence, 'X-Ada-Encryption': 'peer-v1', 'Cache-Control': 'no-store' });
          await pipeline(readStream(path), response, { signal });
        } finally { await rm(path, { force: true }); this.exports.delete(controller); }
        return;
      }
      if (url.pathname === '/asset' && request.method === 'GET') {
        const controller = new AbortController(); this.exports.add(controller);
        const signal = AbortSignal.any([this.lifetime.signal, controller.signal]);
        try {
        const file = await this.persistence.transfer('asset', url.searchParams.get('hash') ?? '');
        if (!file) { answer(response, 404, { error: 'This file is unavailable.' }); return; }
        const input = await new KnowledgeAssets(this.directory, this.persistence).openVerified(url.searchParams.get('hash')!, file.bytes, signal);
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.bytes, 'Cache-Control': 'no-store' });
        await pipeline(storedStream(input, signal), response, { signal }); return;
        } finally { this.exports.delete(controller); }
      }
      answer(response, 404, { error: 'Unknown device request.' });
    } catch (error) { if (!response.headersSent) answer(response, 400, { error: persistenceDetail(error, 'Device request failed.') }); else response.destroy(); }
  }
  async close() {
    this.lifetime.abort(); if (this.timer) clearInterval(this.timer);
    await this.tickRunning; await this.stopListener(); await this.whenIdle(); await this.configWrites;
  }
}
