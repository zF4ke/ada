import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { Devices, decodeInvitation } from '../apps/server/src/devices/service.ts';
import { tailscaleAddress } from '../apps/server/src/devices/tailscale.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { startServer } from '../apps/server/src/http.ts';
import { databaseUsage } from '../apps/server/src/devices/storage.ts';

test('device invitations reject IP spellings that URL parsing can redirect outside Tailscale', () => {
  const invitation = (host: string) => `ada1:${Buffer.from(JSON.stringify({ protocol: 1,
    device: { id: randomUUID(), name: 'Fixture peer', host, port: 43127, role: 'server', version: 'fixture' },
    token: 'a'.repeat(64), expires: Date.now() + 60000,
  })).toString('base64url')}`;
  assert.equal(new URL('http://100.064.0.1').hostname, '100.52.0.1');
  for (const host of ['100.064.0.1', '100.64.0.01', '100.0x40.0.1', '100.64.0.', ' 100.64.0.1']) {
    assert.equal(tailscaleAddress(host), false, host);
    assert.throws(() => decodeInvitation(invitation(host)), /invalid or expired/);
  }
  for (const host of ['100.64.0.1', '100.127.255.254']) {
    assert.equal(tailscaleAddress(host), true);
    assert.equal(decodeInvitation(invitation(host)).device.host, host);
  }
});

test('a pairing reply cannot replace the invited network endpoint', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada pairing reply ')), peerId = randomUUID();
  const persistence = { transfer: async (method: string) => method === 'conflicts' ? [] : { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 } };
  const devices = new Devices(directory, persistence as never, async () => ({ added: 0, conflicts: 0 }), async () => {}, () => true,
    { allowLoopback: true, port: 0, discover: async () => ({ name: 'Fixture host', host: '127.0.0.1', devices: [] }) });
  const transport = globalThis.fetch;
  try {
    await devices.initialize();
    const device = { id: peerId, name: 'Fixture peer', host: '127.0.0.1', port: 43127, role: 'server', version: 'fixture' };
    const code = `ada1:${Buffer.from(JSON.stringify({ protocol: 1, device, token: 'a'.repeat(64), expires: Date.now() + 60000 })).toString('base64url')}`;
    globalThis.fetch = async () => Response.json({ device: { ...device, host: '127.0.0.2' }, token: 'b'.repeat(64) });
    await assert.rejects(devices.command({ action: 'pair', code }), /invalid identity/);
    assert.equal((await devices.state()).peers.length, 0);
  } finally {
    globalThis.fetch = transport;
    await devices.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(directory.includes('Ada pairing reply '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('database usage distinguishes an unavailable file from absent optional journals', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada database size ')), path = join(directory, 'size.sqlite');
  try {
    assert.equal(await databaseUsage(path), null);
    await writeFile(path, Buffer.alloc(4096));
    assert.deepEqual(await databaseUsage(path), { mainBytes: 4096, walBytes: 0, sharedMemoryBytes: 0, totalBytes: 4096 });
    await writeFile(path + '-wal', Buffer.alloc(8192)); await writeFile(path + '-shm', Buffer.alloc(128));
    assert.deepEqual(await databaseUsage(path), { mainBytes: 4096, walBytes: 8192, sharedMemoryBytes: 128, totalBytes: 12416 });
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true });
  }
});

test('refresh discovers changed device state without starting knowledge transfers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada device refresh '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let busy = true, discoveries = 0;
  await writeFile(join(directory, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: true, port: 0,
    peers: [{ id: randomUUID(), name: 'Paired server', host: '127.0.0.1', port: 1, role: 'server', version: '0.6.0', incoming: 'a'.repeat(64), outgoing: 'b'.repeat(64), enabled: true, intervalSeconds: 60 }] }));
  const devices = new Devices(directory, persistence, async () => { throw new Error('Refresh must not merge knowledge.'); }, async () => {}, () => busy,
    { allowLoopback: true, tickMs: 60_000, discover: async () => ({ name: `PC ${++discoveries}`, host: '127.0.0.1', devices: [{ name: 'Laptop', host: '100.64.0.2', online: discoveries > 1, os: 'windows' }] }) });
  try {
    await devices.initialize(); busy = false;
    const initial = await devices.state(); assert.equal(initial.discovered[0]?.online, false);
    const databaseFiles = await Promise.all(['ada.sqlite', 'ada.sqlite-wal', 'ada.sqlite-shm'].map(name => stat(join(directory, name)).then(value => value.size, error => { if (error.code === 'ENOENT') return 0; throw error; })));
    assert.equal(initial.database?.totalBytes, databaseFiles.reduce((sum, bytes) => sum + bytes, 0), 'The displayed database includes its active journal and shared-memory files.');
    assert.ok(initial.database!.totalBytes > initial.knowledge.assetBytes, 'Attachment bytes are not the full database size.');
    await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Retained text without an attachment. '.repeat(6000) } });
    const grown = await devices.state();
    assert.ok(grown.database!.totalBytes > initial.database!.totalBytes, 'Database usage reflects growth from retained text and its WAL.');
    assert.equal(grown.knowledge.assetBytes, 0);
    const refreshed = await devices.command({ action: 'refresh' }); assert.ok('local' in refreshed);
    assert.equal(refreshed.local.name, 'PC 2'); assert.equal(refreshed.discovered[0]?.online, true);
    assert.equal(refreshed.peers[0]?.state, 'offline'); assert.equal(refreshed.peers[0]?.lastSynced, undefined);
    await devices.whenIdle(); assert.equal((await devices.state()).peers[0]?.state, 'offline');
  } finally {
    await devices.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('paired servers verify files, survive offline periods and restart, and reject unauthenticated access', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada devices '));
  const aDir = join(root, 'a'), bDir = join(root, 'b');
  const { mkdir } = await import('node:fs/promises'); await mkdir(aDir); await mkdir(bDir);
  const a = new Persistence(join(aDir, 'ada.sqlite')), b = new Persistence(join(bDir, 'ada.sqlite')); await Promise.all([a.ready, b.ready]);
  const make = (directory: string, persistence: Persistence, name: string) => new Devices(directory, persistence, async (path, _signal, secret) => {
    const plan = await persistence.transfer('inspectSnapshot', path, secret);
    for (const id of plan.localErasureRoots) { const deletion = await persistence.deletionPlan([id]); await persistence.eraseKnowledge(randomUUID(), [id], deletion.fingerprint); }
    return persistence.transfer('mergeSnapshot', path, join(directory, 'assets'), secret);
  }, async (_request, response) => { response.writeHead(200); response.end('proxy fixture'); }, () => false,
  { allowLoopback: true, port: 0, tickMs: 100, discover: async () => ({ name, host: '127.0.0.1', devices: [] }) });
  let first = make(aDir, a, 'Desktop'), second = make(bDir, b, 'Laptop');
  try {
    const file = await new KnowledgeAssets(aDir, a).stage(Buffer.from('A verified attached file.'));
    const source = await a.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Keep this attachment.', attachments: [{ id: randomUUID(), name: 'note.txt', mediaType: 'text/plain', ...file, path: join(aDir, 'assets', file.hash.slice(0, 2), file.hash) }] } });
    await first.initialize(); await second.initialize();
    const identity = (await first.state()).local;
    assert.equal((await fetch(`http://${identity.host}:${identity.port}/summary`)).status, 401);
    assert.equal((await fetch(`http://${identity.host}:${identity.port}/v1/input`, { method: 'POST' })).status, 401);
    const invite = await first.command({ action: 'invite' }); assert.ok('code' in invite);
    await second.command({ action: 'pair', code: invite.code });
    await second.whenIdle();
    const transferred = await b.knowledge('inspect', source.recordId); assert.ok(transferred?.content.kind === 'source');
    if (transferred.content.kind === 'source') {
      const attachment = transferred.content.attachments![0]!;
      assert.notEqual(attachment.path, source.content.kind === 'source' ? source.content.attachments![0]!.path : '');
      assert.equal((await readFile(attachment.path)).toString(), 'A verified attached file.');
    }
    await first.close();
    const offline = await b.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Saved while the desktop was offline.' } });
    await second.command({ action: 'sync' }); await second.whenIdle();
    assert.equal((await second.state()).peers[0]?.state, 'offline');
    first = make(aDir, a, 'Desktop'); await first.initialize(); await first.whenIdle();
    assert.ok(await a.knowledge('inspect', offline.recordId));
    await second.close(); second = make(bDir, b, 'Laptop'); await second.initialize(); await second.whenIdle();
    assert.equal((await second.state()).peers.length, 1); assert.equal((await second.state()).peers[0]?.lastSynced !== undefined, true);
    const status = await second.state();
    assert.equal(Object.hasOwn(status.peers[0]!, 'incoming'), false, 'Pairing credentials never enter the public peer state.');
    assert.equal(Object.hasOwn(status.peers[0]!, 'outgoing'), false, 'Transfer directions must not expose pairing credentials.');
    assert.equal((await b.snapshot()).tasks?.length ?? 0, 0);
    await second.command({ action: 'configure', id: status.peers[0]!.id, enabled: false, intervalSeconds: 300 });
    assert.equal((await second.state()).peers[0]?.state, 'paused');
  } finally { await Promise.allSettled([first.close(), second.close()]); await Promise.all([a.close(), b.close()]); assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('HTTP pairing proxies a remote client and propagates erasure through both server runtimes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada HTTP sync '));
  const aDir = join(root, 'a'), bDir = join(root, 'b');
  const { mkdir } = await import('node:fs/promises'); await mkdir(aDir); await mkdir(bDir);
  const seed = new Persistence(join(aDir, 'ada.sqlite')); await seed.ready;
  const file = await new KnowledgeAssets(aDir, seed).stage(Buffer.from('A file that must disappear on both replicas.'));
  const source = await seed.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Erase this source later.', attachments: [{ id: randomUUID(), name: 'erase.txt', mediaType: 'text/plain', ...file, path: join(aDir, 'assets', file.hash.slice(0, 2), file.hash) }] } });
  await seed.close();
  const devices = (name: string) => ({ allowLoopback: true, port: 0, tickMs: 100, discover: async () => ({ name, host: '127.0.0.1', devices: [] }) });
  const a = await startServer(aDir, { devices: devices('Desktop') });
  const b = await startServer(bDir, { devices: devices('Laptop') });
  const request = async (server: typeof a, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${server.connection.port}${path}`, { headers: { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
    return { status: response.status, value: await response.json() as any };
  };
  const until = async (check: () => Promise<boolean>) => {
    const deadline = Date.now() + 15000;
    while (!await check()) { assert.ok(Date.now() < deadline, 'Knowledge transfer did not finish.'); await new Promise(resolve => setTimeout(resolve, 100)); }
  };
  try {
    const invite = await request(a, '/v1/devices', { action: 'invite' }); assert.equal(invite.status, 200, JSON.stringify(invite.value));
    assert.equal((await request(b, '/v1/devices', { action: 'pair', code: invite.value.code })).status, 200);
    await until(async () => (await request(b, `/v1/knowledge/record?id=${source.recordId}`)).status === 200);
    const transferred = (await request(b, `/v1/knowledge/record?id=${source.recordId}`)).value;
    const remotePath = transferred.content.attachments[0].path;
    assert.equal((await readFile(remotePath)).toString(), 'A file that must disappear on both replicas.');
    const clientInvite = await request(a, '/v1/devices', { action: 'invite' });
    const invitation = JSON.parse(Buffer.from(clientInvite.value.code.slice(5), 'base64url').toString());
    const endpoint = `http://${invitation.device.host}:${invitation.device.port}`;
    const paired = await fetch(`${endpoint}/pair`, { method: 'POST', headers: { Authorization: `Bearer ${invitation.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ device: { id: randomUUID(), name: 'Client', host: '127.0.0.1', port: 0, role: 'client', version: '0.6.0' }, incoming: 'c'.repeat(64) }) });
    assert.equal(paired.status, 200);
    const client = await paired.json() as { token: string };
    const health = await fetch(`${endpoint}/v1/health`, { headers: { Authorization: `Bearer ${client.token}` } });
    assert.equal(health.status, 200); assert.equal((await health.json() as any).instanceId, a.connection.instanceId);
    assert.equal((await fetch(`${endpoint}/v1/health`)).status, 401);
    const plan = await request(a, '/v1/knowledge/deletion/plan', { roots: [source.recordId] }); assert.equal(plan.status, 200);
    const erased = await request(a, '/v1/knowledge/deletion/erase', { id: randomUUID(), roots: [source.recordId], fingerprint: plan.value.fingerprint });
    assert.equal(erased.status, 200); assert.equal(erased.value.complete, true);
    assert.equal((await request(b, '/v1/devices', { action: 'sync' })).status, 200);
    await until(async () => (await request(b, `/v1/knowledge/record?id=${source.recordId}`)).status === 404);
    await assert.rejects(readFile(remotePath));
    assert.equal((await request(b, '/v1/health')).value.runtimeFailed, false);
  } finally {
    await Promise.allSettled([a.close(), b.close()]);
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
