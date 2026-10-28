import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('desktop model requests send the expected revision and distinguish configuration conflicts from other failures', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada configuration transport '));
  let events: ServerResponse | undefined;
  const observed: { revision: string | string[] | undefined; body: unknown }[] = [];
  let conflict = true;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': fixture\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/models/configuration') {
      let text = '';request.on('data', value => { text += value; });request.on('end', () => {
        observed.push({ revision: request.headers['x-ada-model-configuration-revision'], body: JSON.parse(text) });
        if (conflict) { response.writeHead(409);response.end(JSON.stringify({ error: 'configuration_changed', message: 'Fixture changed.' })); }
        else { response.writeHead(400);response.end(JSON.stringify({ error: 'configuration_invalid', message: 'Fixture invalid.' })); }
      });return;
    }
    response.end(JSON.stringify({ version: 1, sequence: 0, messages: [], tasks: [], handling: [] }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();assert.ok(address && typeof address !== 'string');
  const local = new LocalStateStore(join(directory, 'input.json'));await local.load();
  const client = new ConversationClient(local, async () => ({ version: 1, port: address.port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  try {
    client.start();
    for (let count = 0; client.state().connection !== 'connected'; count++) { assert.ok(count < 500);await new Promise(done => setTimeout(done, 5)); }
    await assert.rejects(client.modelRequest('/configuration', { selected: 'fixture' }, true, 'a'.repeat(64)), error => error instanceof Error && 'code' in error && error.code === 'configuration_changed');
    conflict = false;
    await assert.rejects(client.modelRequest('/configuration', { selected: 'other' }, true), error => error instanceof Error && error.message === 'Fixture invalid.' && !('code' in error));
    assert.deepEqual(observed, [{ revision: 'a'.repeat(64), body: { selected: 'fixture' } }, { revision: undefined, body: { selected: 'other' } }]);
  } finally {
    await client.dispose();events?.end();server.closeAllConnections();await new Promise<void>(done => server.close(() => done()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada configuration transport '));await rm(directory, { recursive: true, force: true });
  }
});
