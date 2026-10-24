import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { Persistence } from '../persistence.ts';
import type { DeviceIdentity, DevicesState, DevicesCommand, SyncPeer, KnowledgeCounts, DeviceRole } from '../../../../packages/protocol/src/devices.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { discoverTailscale, tailscaleAddress } from './tailscale.ts';
import { fileIdentity, download, readStream, storedStream } from './files.ts';
import { buildIdentity } from '../build-identity.ts';
import { persistenceDetail } from '../persistence.ts';
import { databaseUsage } from './storage.ts';
import { loadProtectedJson, saveProtectedJson } from '../security/protected-json.ts';
import { TransferProgress, activeTransfer, syncId } from './progress.ts';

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
  private progress = new TransferProgress();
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
        const progress = this.progress.read(peer.id), active = activeTransfer(progress?.incoming) || activeTransfer(progress?.outgoing);
        const transferState = active ? 'syncing' : state?.state ?? (progress ? Object.values(progress).some(value => value.phase === 'error') ? 'error' : 'ready' : 'offline');
        return { ...peer, ...(progress ? { progress } : {}), state: peer.role === 'client' ? (this.connectedClients.get(peer.id) ?? 0) > 0 || peer.lastSeen && Date.now() - Date.parse(peer.lastSeen) < 60_000 ? 'ready' : 'offline' : !peer.enabled || !this.config.enabled ? 'paused' : transferState, ...(state?.error && peer.enabled && this.config.enabled ? { error: state.error } : {}), ...(state?.next ? { nextSync: new Date(state.next).toISOString() } : {}) };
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
      if (!identityValid(joined.device) || !this.validHost(joined.device.host) || joined.device.id !== invitation.device.id ||
          joined.device.host !== invitation.device.host || joined.device.port !== invitation.device.port || !/^[a-f0-9]{64}$/.test(joined.token)) throw new Error('The other server returned an invalid identity.');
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
    const id = randomUUID(); this.progress.begin(peer.id, 'incoming', id);
    const update = (changes: Parameters<TransferProgress['update']>[3]) => this.progress.update(peer.id, 'incoming', id, changes);
    const received = (bytes: number) => this.progress.add(peer.id, 'incoming', id, bytes);
    const request = (path: string) => fetch(`${endpoint}${path}`, { headers: { Authorization: `Bearer ${peer.outgoing}`, 'X-Ada-Sync-Id': id }, signal, redirect: 'error' });
    let reportsProgress = false;
    const notify = async (phase: 'checking-files' | 'files' | 'applying' | 'complete' | 'error') => {
      if (!reportsProgress || this.lifetime.signal.aborted) return;
      const progress = this.progress.read(peer.id)?.incoming;
      try { const response = await fetch(`${endpoint}/sync-progress`, { method: 'POST', headers: { Authorization: `Bearer ${peer.outgoing}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, phase, totalBytes: progress?.totalBytes, totalKnown: progress?.totalKnown }),
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(2000)]), redirect: 'error' }); await response.body?.cancel(); } catch { /* Status delivery must not replay or undo a committed merge. */ }
    };
    try {
      const response = await request('/summary');
      if (!response.ok) throw new Error(response.status === 401 ? 'This server is no longer paired. Connect it again.' : 'The other server is busy. Ada will retry.');
      const summary = await response.json() as { device: DeviceIdentity; knowledge: KnowledgeCounts; syncProgress?: number };
      reportsProgress = summary.syncProgress === 1;
      if (summary.device.id !== peer.id || !Number.isSafeInteger(summary.knowledge?.sequence) || summary.knowledge.sequence < 0) throw new Error('The other server has changed identity. Pair it again.');
      peer.lastSeen = new Date().toISOString(); peer.knowledge = summary.knowledge;
      if (peer.remoteSequence === summary.knowledge.sequence) { peer.lastSynced = peer.lastSeen; await this.save(); update({ totalBytes: 0, totalKnown: true }); await notify('complete'); update({ phase: 'complete' }); return; }
      const path = join(this.temporary, `${randomUUID()}.incoming.sqlite`);
      this.incomingPaths.set(peer.id, path);
      try {
        update({ phase: 'preparing' });
        const snapshot = await request('/snapshot');
        if (snapshot.headers.get('x-ada-encryption') !== 'peer-v1') throw new Error('Update both Ada servers before syncing encrypted knowledge.');
        const sequence = Number(snapshot.headers.get('x-ada-sequence')), expected = snapshot.headers.get('x-ada-hash') ?? '';
        if (!Number.isSafeInteger(sequence) || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('The knowledge transfer has no verified identity.');
        const lengthHeader = snapshot.headers.get('content-length'), length = lengthHeader === null ? undefined : Number(lengthHeader);
        update({ phase: 'snapshot', ...(length !== undefined && Number.isSafeInteger(length) && length >= 0 ? { totalBytes: length } : {}) });
        const snapshotBytes = await download(snapshot, path, 256 * 1024 * 1024, signal, expected, false, received);
        update({ phase: 'checking-files' }); await notify('checking-files');
        const plan = await this.persistence.transfer('inspectSnapshot', path, peer.outgoing);
        const assets = new KnowledgeAssets(this.directory, this.persistence);
        const missing: typeof plan.assets = [];
        for (const file of plan.assets) {
          let present = false;
          try { const local = await assets.openVerified(file.hash, file.bytes, signal); await local.close(); present = true; } catch { /* Download only missing verified files. */ }
          if (!present) missing.push(file);
        }
        update({ totalBytes: snapshotBytes + missing.reduce((sum, file) => sum + file.bytes, 0), totalKnown: true, phase: 'files' }); await notify('files');
        for (const file of missing) {
          const temporary = join(this.temporary, `${randomUUID()}.asset`);
          try {
            update({ phase: 'files' });
            const size = await download(await request(`/asset?hash=${file.hash}`), temporary, file.bytes, signal, file.hash, true, received);
            if (size !== file.bytes) throw new Error('The attached file was truncated.');
            update({ phase: 'verifying' });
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
        signal.throwIfAborted();
        if (!this.config.peers.includes(peer) || !this.config.enabled || !force && !peer.enabled) throw new Error('Sync stopped before applying changes.');
        update({ phase: 'applying' }); await notify('applying');
        const result = await this.merge(path, signal, peer.outgoing); peer.received = (peer.received ?? 0) + result.added; peer.remoteSequence = sequence;
        peer.lastSynced = new Date().toISOString(); await this.save();
        await notify('complete'); update({ phase: 'complete' });
      } finally { this.incomingPaths.delete(peer.id); await rm(path, { force: true }); }
    } catch (error) {
      await notify('error'); update({ phase: 'error', error: persistenceDetail(error, 'Sync interrupted. Ada will retry.') }); throw error;
    }
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    const address = request.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
    if (!this.validHost(address) || request.headers.origin) { answer(response, 403, { error: 'Tailscale connections only.' }); return; }
    const authorization = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
    let sending: { peer: string; id: string } | undefined;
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
      if (url.pathname === '/sync-progress' && request.method === 'POST') {
        const value = await body(request) as { id: string; phase: string; totalBytes?: number; totalKnown?: boolean };
        const current = this.progress.read(peer.id)?.outgoing;
        if (!syncId(value.id) || !['checking-files', 'files', 'applying', 'complete', 'error'].includes(value.phase) ||
          typeof value.totalKnown !== 'boolean' || value.totalBytes !== undefined && (!Number.isSafeInteger(value.totalBytes) || value.totalBytes < 0)) throw new Error('Invalid sync progress receipt.');
        if (!current || current.id !== value.id || !activeTransfer(current)) { answer(response, 409, { error: 'This transfer is no longer active.' }); return; }
        if (value.phase === 'complete' && (!value.totalKnown || value.totalBytes !== current.bytes)) throw new Error('Transfer completion has no matching byte total.');
        const totals = value.totalBytes !== undefined && value.totalBytes >= current.bytes ? { totalBytes: value.totalBytes, totalKnown: value.totalKnown } : {};
        this.progress.update(peer.id, 'outgoing', value.id, { ...totals, phase: value.phase as 'files' | 'checking-files' | 'applying' | 'complete' | 'error',
          ...(value.phase === 'error' ? { error: 'The other PC could not finish this sync. It can retry.' } : {}) });
        answer(response, 200, { accepted: true }); return;
      }
      const transferId = request.headers['x-ada-sync-id'];
      if (transferId !== undefined && !syncId(transferId)) throw new Error('Invalid sync transfer identity.');
      if (transferId && ['/summary', '/snapshot', '/asset'].includes(url.pathname)) {
        if (url.pathname === '/summary') this.progress.begin(peer.id, 'outgoing', transferId);
        const current = this.progress.read(peer.id)?.outgoing;
        if (current?.id === transferId && activeTransfer(current)) sending = { peer: peer.id, id: transferId };
      }
      const update = (changes: Parameters<TransferProgress['update']>[3]) => { if (sending) this.progress.update(sending.peer, 'outgoing', sending.id, changes); };
      const counter = () => new Transform({ transform: (chunk: Buffer, _encoding, callback) => {
        if (sending) this.progress.add(sending.peer, 'outgoing', sending.id, chunk.length); callback(null, chunk);
      } });
      if (url.pathname === '/summary' && request.method === 'GET') { answer(response, 200, { device: this.identity(), knowledge: await this.persistence.transfer('summary'), database: await databaseUsage(this.persistence.databasePath), syncProgress: 1 }); return; }
      if (url.pathname === '/snapshot' && request.method === 'GET') {
        const path = join(this.temporary, `${randomUUID()}.outgoing.sqlite`);
        const controller = new AbortController(); this.exports.add(controller);
        const signal = AbortSignal.any([this.lifetime.signal, controller.signal]);
        response.once('close', () => { if (!response.writableFinished) controller.abort(); });
        try {
          update({ phase: 'preparing' });
          const summary = await this.persistence.transfer('writeSnapshot', path, peer.incoming), file = await fileIdentity(path, signal);
          update({ phase: 'snapshot', totalBytes: file.bytes });
          response.writeHead(200, { 'Content-Type': 'application/vnd.ada.knowledge', 'Content-Length': file.bytes, 'X-Ada-Hash': file.hash, 'X-Ada-Sequence': summary.sequence, 'X-Ada-Encryption': 'peer-v1', 'Cache-Control': 'no-store' });
          await pipeline(readStream(path), counter(), response, { signal }); update({ phase: 'checking-files' });
        } finally { await rm(path, { force: true }); this.exports.delete(controller); }
        return;
      }
      if (url.pathname === '/asset' && request.method === 'GET') {
        const controller = new AbortController(); this.exports.add(controller);
        const signal = AbortSignal.any([this.lifetime.signal, controller.signal]);
        response.once('close', () => { if (!response.writableFinished) controller.abort(); });
        try {
        const file = await this.persistence.transfer('asset', url.searchParams.get('hash') ?? '');
        if (!file) { answer(response, 404, { error: 'This file is unavailable.' }); return; }
        const input = await new KnowledgeAssets(this.directory, this.persistence).openVerified(url.searchParams.get('hash')!, file.bytes, signal);
        update({ phase: 'files' });
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.bytes, 'Cache-Control': 'no-store' });
        await pipeline(storedStream(input, signal), counter(), response, { signal }); update({ phase: 'verifying' }); return;
        } finally { this.exports.delete(controller); }
      }
      answer(response, 404, { error: 'Unknown device request.' });
    } catch (error) {
      if (sending) this.progress.update(sending.peer, 'outgoing', sending.id, { phase: 'error', error: 'Sending stopped before the other PC confirmed sync.' });
      if (!response.headersSent) answer(response, 400, { error: persistenceDetail(error, 'Device request failed.') }); else response.destroy();
    }
  }
  async close() {
    this.lifetime.abort(); if (this.timer) clearInterval(this.timer);
    await this.tickRunning; await this.stopListener(); await this.whenIdle(); await this.configWrites;
  }
}
