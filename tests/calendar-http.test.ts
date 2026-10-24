import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../apps/server/src/http.ts';
import { installBuiltinServerFixture } from './builtin-plugin-fixture.ts';

test('calendar Settings requires authentication and explicit write consent without exposing credentials', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada-calendar-http-'));
  const server = await startServer(directory, { suspended: true, probe: true, devices: false });
  await server.resumeRuntime();
  const url = `http://127.0.0.1:${server.connection.port}/v1/models/calendar`;
  const headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
  const command = (body: unknown) => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    await installBuiltinServerFixture(directory, server, 'google-calendar');
    assert.equal((await fetch(url)).status, 401);
    assert.deepEqual(await (await fetch(url, { headers })).json(), { configured: false, connected: false, authorizing: false, authorizationPending: false });
    const configured = await command({ action: 'configure', clientId: '1234567890-fixture.apps.googleusercontent.com', clientSecret: 'fixture-secret' });
    assert.equal(configured.status, 200, await configured.clone().text());
    assert.deepEqual(await configured.json(), { configured: true, connected: false, authorizing: false, apiSetup: {
      calendar: 'https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/overview?project=1234567890',
      tasks: 'https://console.cloud.google.com/apis/api/tasks.googleapis.com/overview?project=1234567890',
    } });
    const auth = await command({ action: 'authorize' });
    assert.equal(auth.status, 200);
    const login = new URL((await auth.json() as { url: string }).url);
    assert.equal(login.origin, 'https://accounts.google.com');
    assert.equal(login.searchParams.get('client_secret'), null);
    assert.ok(!login.searchParams.get('scope')?.split(' ').includes('https://www.googleapis.com/auth/tasks'));
    const writing = await command({ action: 'authorize', access: 'read-write' });
    const writeLogin = new URL((await writing.json() as { url: string }).url);
    assert.ok(writeLogin.searchParams.get('scope')?.split(' ').includes('https://www.googleapis.com/auth/tasks'));
    assert.ok(writeLogin.searchParams.get('scope')?.split(' ').includes('https://www.googleapis.com/auth/calendar.events'));
    assert.equal((await command({ action: 'create' })).status, 400);
    const disconnected = await command({ action: 'disconnect' });
    assert.deepEqual(await disconnected.json(), { configured: false, connected: false, authorizing: false });
    assert.deepEqual(await (await fetch(url, { headers })).json(), { configured: false, connected: false, authorizing: false, authorizationPending: false });
    const catalog = await server.plugins.catalog();
    assert.deepEqual([...new Set(catalog.tools.filter(item => item.binding.package.id === 'ada.google-calendar').flatMap(item => item.tool.aliases ?? []))].sort(), ['calendar_events', 'calendar_list', 'calendar_task_lists', 'calendar_tasks', 'calendar_write_event', 'calendar_write_task']);
  } finally {
    await server.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
