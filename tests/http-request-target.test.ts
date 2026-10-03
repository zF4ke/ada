import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { Devices } from '../apps/server/src/devices/service.ts';

// Fetch rejects this URL before sending it. A raw request exercises the server handler.
function malformedTarget(port: number, token?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    let response = '';
    socket.setTimeout(5000, () => socket.destroy(new Error('The malformed request did not receive a response.')));
    socket.on('error', reject);
    socket.on('data', chunk => { response += chunk.toString('utf8'); });
    socket.on('end', () => resolve(response));
    socket.on('connect', () => socket.write(`GET http://[/ HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n${token ? `Authorization: Bearer ${token}\r\n` : ''}\r\n`));
  });
}

async function removeFixture(directory: string) {
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

test('authenticated local malformed request returns 400 and leaves the server healthy', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada local request target '));
  const server = await startServer(directory, { suspended: true, probe: true, devices: false });
  try {
    const response = await malformedTarget(server.connection.port, server.connection.token);
    assert.match(response, /^HTTP\/1\.1 400 /);
    assert.match(response, /Invalid request URL/);
    const healthy = await fetch(`http://127.0.0.1:${server.connection.port}/v1/health`,
      { headers: { Authorization: `Bearer ${server.connection.token}` } });
    assert.equal(healthy.status, 200);
    assert.equal((await healthy.json() as { runtimeFailed: boolean }).runtimeFailed, false);
  } finally { await server.close(); await removeFixture(directory); }
});

test('device malformed request returns 400 and preserves authenticated peer access', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada device request target '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const incoming = 'a'.repeat(64);
  await writeFile(join(directory, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: true, port: 0,
    peers: [{ id: randomUUID(), name: 'Fixture peer', host: '127.0.0.1', port: 1, role: 'client', version: 'fixture',
      incoming, outgoing: 'b'.repeat(64), enabled: true, intervalSeconds: 60 }] }));
  const devices = new Devices(directory, persistence, async () => { throw new Error('No knowledge merge was requested.'); },
    async () => { throw new Error('No proxy request was made.'); }, () => false,
    { allowLoopback: true, port: 0, tickMs: 60000, discover: async () => ({ name: 'Fixture server', host: '127.0.0.1', devices: [] }) });
  try {
    await devices.initialize();
    const state = await devices.state();
    assert.equal(state.listening, true);
    const response = await malformedTarget(state.local.port);
    assert.match(response, /^HTTP\/1\.1 400 /);
    assert.match(response, /Invalid URL/);
    const summary = await fetch(`http://127.0.0.1:${state.local.port}/summary`, { headers: { Authorization: `Bearer ${incoming}` } });
    assert.equal(summary.status, 200);
    assert.equal((await summary.json() as { device: { id: string } }).device.id, state.local.id);
  } finally { await devices.close(); await persistence.close(); await removeFixture(directory); }
});
