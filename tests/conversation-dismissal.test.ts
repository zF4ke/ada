import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('bulk dismissal acknowledges only selected findings and captures current inputs before delivery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada dismissal '));
  const inputId = randomUUID(), visible = randomUUID(), unseen = randomUUID(), later = randomUUID();
  const receipts = new Set<string>(), requests: string[] = [];
  let events: ServerResponse | undefined, held: ServerResponse | undefined, fail = true;
  const server = createServer(async (request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/conversation/page') {
      response.end(JSON.stringify({ version: 1, sequence: 1, messages: [{ kind: 'input.accepted', sequence: 1, commandId: inputId, receivedAt: new Date().toISOString(), content: 'Saved note.', handling: 'pending' }] })); return;
    }
    if (request.url === '/v1/knowledge/insights/ack') {
      let body = ''; for await (const chunk of request) body += chunk;
      const receipt = JSON.parse(body); requests.push(receipt.id);
      assert.equal(receipt.kind, 'dismissed');
      if (fail) { response.writeHead(503).end('{}'); return; }
      receipts.add(receipt.id); held = response; return;
    }
    response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = new LocalStateStore(join(directory, 'input.json')); await local.load();
  const port = (server.address() as import('node:net').AddressInfo).port;
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  async function until(check: () => boolean) { for (let i = 0; !check(); i++) { assert.ok(i < 500, 'Expected desktop state.'); await new Promise(resolve => setTimeout(resolve, 5)); } }
  try {
    client.start(); await until(() => !!events && client.state().connection === 'connected');
    await assert.rejects(client.dismissAllInputs([visible]), /acknowledge/);
    assert.deepEqual(local.read().dismissed ?? [], [], 'Failed delivery keeps chat available for retry.');
    fail = false;
    const pending = client.dismissAllInputs([visible, visible]); await until(() => !!held);
    events!.write(`data: ${JSON.stringify({ kind: 'input.accepted', sequence: 2, commandId: later, receivedAt: new Date().toISOString(), content: 'Arrived after clicking.', handling: 'pending' })}\n\n`);
    await until(() => client.state().snapshot.messages.some(message => message.commandId === later));
    held!.end('{}'); held = undefined; await pending;
    assert.deepEqual(local.read().dismissed, [inputId]);
    assert.ok(!local.read().dismissed!.includes(later));
    assert.deepEqual(requests, [visible, visible], 'Duplicate identities within one click produce one receipt.');
    assert.deepEqual([...receipts], [visible]); assert.ok(!receipts.has(unseen));
    const reopened = new LocalStateStore(join(directory, 'input.json')); await reopened.load();
    assert.deepEqual(reopened.read().dismissed, [inputId]);
    await assert.rejects(client.dismissAllInputs(['invalid']), /current page/);
    assert.equal(requests.length, 2, 'Invalid IPC input never dispatches a receipt.');
  } finally {
    held?.end('{}'); await client.dispose(); events?.end(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
