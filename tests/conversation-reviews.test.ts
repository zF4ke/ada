import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('an older memory review page cannot replace the visible page task controls', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada review page race '));
  const responses: ServerResponse[] = []; let events: ServerResponse | undefined;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    if (request.url?.startsWith('/v1/knowledge/reviews')) { responses.push(response); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ version: 1, sequence: 0, messages: [] }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  const local = new LocalStateStore(join(directory, 'local.json')); await local.load();
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  const wait = async (predicate: () => boolean) => { for (let count = 0; !predicate(); count++) { assert.ok(count < 500); await new Promise(done => setTimeout(done, 10)); } };
  try {
    client.start(); await wait(() => client.state().connection === 'connected');
    const oldId = randomUUID(), currentId = randomUUID(), older = client.memoryReviews(20);
    await wait(() => responses.length === 1); const latest = client.memoryReviews(); await wait(() => responses.length === 2);
    const page = (id: string) => ({ enabled: true, sequence: 1, jobs: [{ taskId: id }], nextCursor: null });
    responses[1]!.end(JSON.stringify(page(currentId))); await latest;
    responses[0]!.end(JSON.stringify(page(oldId))); await older;
    await client.controlTask(currentId, 1, 'stop');
    await assert.rejects(client.controlTask(oldId, 1, 'stop'), /Unknown task/);
    const epoch = client.state().connectionEpoch!;
    assert.ok(epoch > 0);
    events!.end();
    await wait(() => client.state().connection === 'connected' && client.state().connectionEpoch! > epoch);
    assert.equal(client.state().snapshot.sequence, 0, 'Reconnection changes its epoch even when snapshot sequence is unchanged.');
  } finally {
    await client.dispose(); events?.end(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada review page race '));
    await rm(directory, { recursive: true, force: true });
  }
});
