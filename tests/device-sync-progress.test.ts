import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { Devices } from '../apps/server/src/devices/service.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { TransferProgress } from '../apps/server/src/devices/progress.ts';
import { download } from '../apps/server/src/devices/files.ts';
import { createServer } from 'node:http';

for (const failMerge of [false, true]) test(`both ends expose transfer bytes and ${failMerge ? 'retain merge failure' : 'wait for merge completion'}`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada sync progress '));
  const aDir = join(root, 'a'), bDir = join(root, 'b'); await mkdir(aDir); await mkdir(bDir);
  const a = new Persistence(join(aDir, 'ada.sqlite')), b = new Persistence(join(bDir, 'ada.sqlite'));
  await Promise.all([a.ready, b.ready]);
  let release!: () => void, reached!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), merging = new Promise<void>(resolve => { reached = resolve; });
  const make = (dir: string, db: Persistence, receiver: boolean) => new Devices(dir, db, async (path, _signal, secret) => {
    if (receiver) { reached(); await gate; if (failMerge) throw new Error('Fixture merge failed.'); }
    return db.transfer('mergeSnapshot', path, join(dir, 'assets'), secret);
  }, async () => {}, () => false, { allowLoopback: true, port: 0, tickMs: 60_000,
    discover: async () => ({ name: receiver ? 'Laptop' : 'Desktop', host: '127.0.0.1', devices: [] }) });
  const first = make(aDir, a, false), second = make(bDir, b, true);
  try {
    const file = await new KnowledgeAssets(aDir, a).stage(Buffer.alloc(256 * 1024, 42));
    await a.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Progress fixture',
      attachments: [{ id: randomUUID(), name: 'fixture.bin', mediaType: 'application/octet-stream', ...file, path: join(aDir, 'assets', file.hash.slice(0, 2), file.hash) }] } });
    await first.initialize(); await second.initialize();
    const invite = await first.command({ action: 'invite' }); assert.ok('code' in invite);
    await second.command({ action: 'pair', code: invite.code });
    await Promise.race([merging, new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error('Merge was not reached.')), 10000); timer.unref(); })]);
    const sender = (await first.state()).peers[0]!, receiver = (await second.state()).peers[0]!;
    assert.equal(sender.state, 'syncing', 'The serving PC must show its outgoing sync.');
    assert.ok(sender.progress?.outgoing, 'The serving PC must expose sending progress.');
    assert.ok(receiver.progress?.incoming, 'The pulling PC must expose receiving progress.');
    assert.equal(sender.progress.outgoing.phase, 'applying');
    assert.equal(receiver.progress.incoming.phase, 'applying');
    assert.ok(receiver.progress.incoming.bytes > file.bytes);
    assert.equal(sender.progress.outgoing.bytes, receiver.progress.incoming.bytes);
    assert.equal(receiver.progress.incoming.totalBytes, receiver.progress.incoming.bytes);
    assert.equal(sender.progress.outgoing.totalBytes, receiver.progress.incoming.totalBytes);
    assert.equal(sender.progress.outgoing.totalKnown, true);
    release(); await second.whenIdle();
    assert.equal((await second.state()).peers[0]!.progress!.incoming!.phase, failMerge ? 'error' : 'complete');
    assert.equal((await first.state()).peers[0]!.progress!.outgoing!.phase, failMerge ? 'error' : 'complete');
    assert.equal((await first.state()).peers[0]!.progress!.outgoing!.bytes, sender.progress.outgoing.bytes);
    if (!failMerge) {
      await second.command({ action: 'sync' }); await second.whenIdle();
      assert.equal((await second.state()).peers[0]!.progress!.incoming!.bytes, 0, 'An unchanged retry does not reuse earlier byte counts.');
      assert.equal((await first.state()).peers[0]!.progress!.outgoing!.bytes, 0);
      await first.command({ action: 'sync' }); await first.whenIdle();
      const reverse = (await first.state()).peers[0]!.progress!.incoming!, sendingBack = (await second.state()).peers[0]!.progress!.outgoing!;
      assert.equal(reverse.phase, 'complete'); assert.ok(reverse.bytes > 0);
      assert.equal(reverse.bytes, sendingBack.bytes); assert.equal(reverse.totalBytes, sendingBack.totalBytes);
      assert.equal((await second.state()).peers[0]!.progress!.incoming!.bytes, 0, 'Sending does not replace the receiving counter.');
    }
  } finally {
    release(); await Promise.all([first.close(), second.close()]); await Promise.all([a.close(), b.close()]);
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true });
  }
});

test('direction counters are independent and late callbacks cannot change a new transfer', () => {
  const progress = new TransferProgress();
  progress.begin('peer', 'incoming', 'old'); progress.begin('peer', 'outgoing', 'sending');
  progress.add('peer', 'incoming', 'old', 12); progress.add('peer', 'outgoing', 'sending', 30);
  progress.begin('peer', 'incoming', 'new'); progress.add('peer', 'incoming', 'old', 100);
  progress.update('peer', 'incoming', 'old', { phase: 'complete' });
  assert.equal(progress.read('peer')!.incoming!.bytes, 0);
  assert.equal(progress.read('peer')!.incoming!.phase, 'checking');
  assert.equal(progress.read('peer')!.outgoing!.bytes, 30);
  const expired = progress.begin('expired', 'outgoing', 'session'); expired.startedAt = new Date(0).toISOString();
  assert.equal(progress.read('expired')!.outgoing!.phase, 'error');
});

for (const encrypted of [false, true]) test(`streamed ${encrypted ? 'protected attachment' : 'snapshot'} download reports chunks before completion and retains verification failures`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada byte progress '));
  let next!: ReadableStreamDefaultController<Uint8Array>, firstChunk!: () => void;
  const observed = new Promise<void>(resolve => { firstChunk = resolve; });
  const response = new Response(new ReadableStream<Uint8Array>({ start(controller) { next = controller; } }));
  const counts: number[] = [], signal = new AbortController().signal;
  try {
    const result = download(response, join(root, 'incoming'), 6, signal, createHash('sha256').update('abcdef').digest('hex'), encrypted,
      bytes => { counts.push(bytes); firstChunk(); });
    next.enqueue(Buffer.from('abc')); await observed; assert.equal(counts.reduce((a, b) => a + b), 3);
    next.enqueue(Buffer.from('def')); next.close(); assert.equal(await result, 6);
    await assert.rejects(download(new Response('broken'), join(root, 'bad'), 6, signal, '0'.repeat(64), encrypted), /failed verification/);
  } finally { assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true }); }
});

test('an older paired server can sync without progress receipts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada older sync '));
  const aDir = join(root, 'a'), bDir = join(root, 'b'); await mkdir(aDir); await mkdir(bDir);
  const a = new Persistence(join(aDir, 'ada.sqlite')), b = new Persistence(join(bDir, 'ada.sqlite')); await Promise.all([a.ready, b.ready]);
  const key = 'a'.repeat(64), id = randomUUID(); let reports = 0;
  const source = await a.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'An older peer.' } });
  const summary = await a.transfer('writeSnapshot', join(root, 'snapshot'), key), payload = await readFile(join(root, 'snapshot'));
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    if (request.url === '/summary') { response.end(JSON.stringify({ device: peer, knowledge: summary })); return; }
    if (request.url === '/snapshot') { response.writeHead(200, { 'X-Ada-Encryption': 'peer-v1', 'X-Ada-Sequence': summary.sequence,
      'X-Ada-Hash': createHash('sha256').update(payload).digest('hex'), 'Content-Length': payload.length }); response.end(payload); return; }
    reports++; response.writeHead(404); response.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const peer = { id, name: 'Older PC', host: '127.0.0.1', port: (server.address() as { port: number }).port, role: 'server', version: '0.13.1' };
  await writeFile(join(bDir, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: true, port: 0,
    peers: [{ ...peer, incoming: 'b'.repeat(64), outgoing: key, enabled: true, intervalSeconds: 60 }] }));
  const devices = new Devices(bDir, b, (path, _signal, secret) => b.transfer('mergeSnapshot', path, join(bDir, 'assets'), secret), async () => {}, () => false,
    { allowLoopback: true, port: 0, tickMs: 60_000, discover: async () => ({ name: 'New PC', host: '127.0.0.1', devices: [] }) });
  try {
    await devices.initialize(); await devices.whenIdle();
    assert.ok(await b.knowledge('inspect', source.recordId));
    assert.equal((await devices.state()).peers[0]!.progress!.incoming!.phase, 'complete');
    assert.equal(reports, 0, 'Capability negotiation avoids new requests to old peers.');
  } finally {
    await devices.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await Promise.all([a.close(), b.close()]); assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true });
  }
});
