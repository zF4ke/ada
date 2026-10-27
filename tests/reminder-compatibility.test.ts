import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('older paired servers retain latest reminders and delivery checks without repeated unsupported queries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada reminder compatibility '));
  const rows = Array.from({ length: 105 }, (_, index) => ({ id: randomUUID(), scheduleId: randomUUID(), dueAt: new Date(index * 60000).toISOString(),
    firedAt: new Date(index * 60000).toISOString(), text: `Reminder ${index}`, kind: 'reminder', taskId: null, acknowledgedAt: null, cursor: index + 1 }));
  let streams: ServerResponse[] = [], recentQueries = 0, currentQueries = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://fixture');
    if (url.pathname === '/v1/events') { streams.push(response); response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/v1/schedules/reminders') {
      if (url.searchParams.has('order')) recentQueries++;
      const pending = rows.filter(item => item.acknowledgedAt === null && item.cursor > Number(url.searchParams.get('after') ?? 0));
      response.end(JSON.stringify({ items: pending.slice(0, 50).map(({ cursor: _cursor, ...item }) => item), nextCursor: pending.length > 50 ? pending[49]!.cursor : null })); return;
    }
    if (url.pathname === '/v1/schedules/deliveries') { currentQueries++; response.end(JSON.stringify({ items: rows.slice(0, 100), cursor: 100 })); return; }
    response.end(JSON.stringify({ version: 1, sequence: 0, messages: [], handling: [], tasks: [] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const local = new LocalStateStore(join(directory, 'local.json')); await local.load();
  const port = (server.address() as import('node:net').AddressInfo).port;
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  try {
    client.start();
    for (let attempts = 0; client.state().connection !== 'connected'; attempts++) { assert.ok(attempts < 500); await new Promise(resolve => setTimeout(resolve, 5)); }
    const current = await client.currentReminders([rows[0]!.id, rows[104]!.id]);
    assert.deepEqual(current.map(item => item.id), [rows[0]!.id, rows[104]!.id]);
    assert.deepEqual((await client.currentReminders([rows[104]!.id])).map(item => item.id), [rows[104]!.id]);
    assert.equal(currentQueries, 1, 'Shape-detected fallback does not repeat the unsupported ids query.');
    const newest = await client.recentReminders();
    assert.equal(newest.items.length, 50); assert.equal(newest.items.at(-1)!.id, rows[104]!.id); assert.equal(newest.order, 'recent');
    const older = await client.recentReminders(newest.nextCursor!);
    assert.equal(older.items.at(-1)!.id, rows[54]!.id); assert.equal(older.items[0]!.id, rows[5]!.id);
    await client.recentReminders(); assert.equal(recentQueries, 1, 'Legacy forward pagination never masquerades as recent pagination.');
  } finally {
    await client.dispose(); for (const stream of streams) stream.end(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada reminder compatibility ')); await rm(directory, { recursive: true, force: true });
  }
});
