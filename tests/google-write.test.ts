import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { GoogleCalendar, GoogleWriteUncertain, googleReadScopes, googleWriteScopes } from '../resources/bundled-plugins/google-calendar/source/server/client.ts';
import { googleWritePlan } from '../resources/bundled-plugins/google-calendar/source/server/write.ts';
import { protect } from '../apps/server/src/models/credentials.ts';
import { builtinPluginFixture } from './builtin-plugin-fixture.ts';
import { requiresStandaloneOperation } from '../apps/server/src/work/operation-policy.ts';

async function fixture(fetcher: typeof fetch, scopes = googleWriteScopes) {
  const root = await mkdtemp(join(tmpdir(), 'Ada Google writes '));
  await writeFile(join(root, 'google-calendar.dpapi'), await protect('protect', Buffer.from(JSON.stringify({ clientId: '1234567890-fixture.apps.googleusercontent.com', clientSecret: 'fixture-secret', access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now() + 3600000, scopes }))));
  return { root, calendar: new GoogleCalendar(root, fetcher), async close() { assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true }); } };
}
const signal = () => new AbortController().signal;
const task = { action: 'create', taskListId: 'list/one', title: 'BG Expansion', dueDate: '2026-10-21' };

test('read-only grants cannot dispatch changes and granted write scopes also support reads', async () => {
  let calls = 0;
  const f = await fixture(async () => { calls++; return Response.json({ items: [] }); }, googleReadScopes);
  try { await assert.rejects(f.calendar.write('task', task, signal(), async () => true), /Write access has not been granted/); assert.equal(calls, 0); }
  finally { await f.close(); }
  const writable = await fixture(async () => Response.json({ items: [] }));
  try { await writable.calendar.read('task-lists', {}, signal()); assert.equal((await writable.calendar.state()).permissions?.tasks, 'read-write'); }
  finally { await writable.close(); }
});

test('OAuth upgrades and downgrades use explicitly requested scopes and persist the actual grant', async () => {
  let granted = googleWriteScopes;
  const f = await fixture(async url => {
    assert.equal(new URL(String(url)).pathname, '/token');
    return Response.json({ token_type: 'Bearer', access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, scope: granted.join(' ') });
  }, googleReadScopes);
  try {
    assert.equal((await f.calendar.state()).permissions?.calendar, 'read-only');
    for (const access of ['read-write', 'read-only'] as const) {
      granted = access === 'read-write' ? googleWriteScopes : googleReadScopes;
      const login = new URL((await f.calendar.authorize(access)).url);
      assert.deepEqual(login.searchParams.get('scope')?.split(' '), granted);
      const callback = new URL(login.searchParams.get('redirect_uri')!);
      callback.searchParams.set('state', login.searchParams.get('state')!); callback.searchParams.set('code', 'fixture-code');
      assert.equal((await fetch(callback)).status, 200);
      const state = await f.calendar.state();
      assert.deepEqual(state.permissions, { calendar: access, tasks: access });
      assert.ok(!JSON.stringify(state).includes('new-access'));
      assert.deepEqual((await new GoogleCalendar(f.root).state()).permissions, state.permissions);
    }
  } finally { await f.calendar.disconnect(); await f.close(); }
});

test('Google writes validate dates, identities and fields before admission, with exclusive write resources', async () => {
  const f = await fixture(async () => { throw new Error('No network allowed'); });
  const plugins = await builtinPluginFixture(f.root, 'google-calendar');
  try {
    assert.deepEqual(await plugins.prepare('calendar_write_task', task), [{ key: 'google/calendar', mode: 'write' }]);
    for (const name of ['calendar_write_event', 'calendar_write_task']) assert.equal(requiresStandaloneOperation(name, (await plugins.runtime.catalog()).tools), true);
    assert.throws(() => googleWritePlan('task', { ...task, dueDate: '2026-10-21T06:00:00Z' }), /without a time/);
    assert.throws(() => googleWritePlan('task', { ...task, dueDate: '2026-02-30' }), /YYYY-MM-DD/);
    assert.throws(() => googleWritePlan('task', { action: 'delete', taskListId: 'list', itemId: 'one' }), /ETag/);
    for (const field of ['taskListId', 'itemId']) for (const segment of ['.', '..']) {
      assert.throws(() => googleWritePlan('task', { action: 'update', taskListId: 'list', itemId: 'one', etag: 'old', title: 'Do not rename a list', [field]: segment }), /identity/);
    }
    assert.throws(() => googleWritePlan('event', { action: 'create', calendarId: 'primary', summary: 'Work', start: '2026-10-21', end: '2026-10-21' }), /end must follow/);
    assert.throws(() => googleWritePlan('event', { action: 'create', calendarId: 'primary', summary: 'Work', start: '2026-10-21', end: '2026-10-22', attendees: [] }), /Invalid.*fields/);
    await assert.rejects(f.calendar.write('task', task, signal(), async () => false), /cancelled before dispatch/);
  } finally { await plugins.close(); await f.close(); }
});

test('create sends once, preserves the scheduled day and verifies the actual returned resource', async () => {
  const calls: string[] = [];
  const f = await fixture(async (url, input) => {
    calls.push(`${input?.method} ${url}`);
    if (input?.method === 'POST') { assert.deepEqual(JSON.parse(String(input.body)), { title: 'BG Expansion', due: '2026-10-21T00:00:00.000Z' }); return Response.json({ id: 'created' }); }
    return Response.json({ id: 'created', title: 'BG Expansion', due: '2026-10-21T00:00:00.000Z', notes: 'fixture-access' });
  });
  try {
    const result = await f.calendar.write('task', task, signal(), async () => true);
    assert.equal(result.verified, true); assert.equal(calls.length, 2);
    assert.match(calls[0]!, /lists\/list%2Fone\/tasks$/); assert.match(calls[1]!, /tasks\/created$/);
    assert.ok(!JSON.stringify(result).includes('fixture-access'));
  } finally { await f.close(); }
});

test('update compares ETags, sends a conditional patch and verifies normalized event times', async () => {
  let calls = 0;
  const existing = { id: 'entry', etag: '"v1"' };
  const f = await fixture(async (_url, input) => {
    calls++;
    if (calls === 1) return Response.json(existing);
    if (calls === 2) { assert.equal(input?.method, 'PATCH'); assert.equal(new Headers(input.headers).get('If-Match'), '"v1"'); return Response.json({ id: 'entry' }); }
    return Response.json({ id: 'entry', start: { dateTime: '2026-10-21T05:00:00Z', timeZone: 'Europe/Lisbon' }, end: { dateTime: '2026-10-21T06:00:00Z', timeZone: 'Europe/Lisbon' } });
  });
  try {
    const result = await f.calendar.write('event', { action: 'update', calendarId: 'primary', itemId: 'entry', etag: '"v1"', start: '2026-10-21T06:00:00+01:00', end: '2026-10-21T07:00:00+01:00', timeZone: 'Europe/Lisbon' }, signal(), async () => true);
    assert.equal(result.verified, true); assert.equal(calls, 3);
  } finally { await f.close(); }
});

test('stale reads refuse dispatch and delete verifies tombstones', async () => {
  let calls = 0;
  const f = await fixture(async () => { calls++; return Response.json({ id: 'one', etag: 'new' }); });
  try { await assert.rejects(f.calendar.write('task', { action: 'delete', taskListId: 'list', itemId: 'one', etag: 'old' }, signal(), async () => true), /changed since the last read/); assert.equal(calls, 1); }
  finally { await f.close(); }
  const deleted = await fixture(async (_url, input) => input?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: 'one', etag: 'old', deleted: true }));
  try { assert.equal((await deleted.calendar.write('task', { action: 'delete', taskListId: 'list', itemId: 'one', etag: 'old' }, signal(), async () => true)).verified, true); }
  finally { await deleted.close(); }
});

for (const failure of ['transport', 'wrong-readback', 'rate-limit'] as const) test(`Google write ${failure} never blindly repeats a change`, async () => {
  let writes = 0;
  const f = await fixture(async (_url, input) => {
    if (input?.method === 'POST') { writes++; if (failure === 'transport') throw new Error('fixture-secret'); return failure === 'rate-limit' ? Response.json({ error: {} }, { status: 429 }) : Response.json({ id: 'created' }); }
    return Response.json({ id: 'created', title: 'Wrong title' });
  });
  try {
    await assert.rejects(f.calendar.write('task', task, signal(), async () => true), failure === 'rate-limit' ? /rate limit/ : GoogleWriteUncertain);
    assert.equal(writes, 1);
  } finally { await f.close(); }
});

test('task adapter retains unknown remote effects while releasing the account for read-only inspection', async () => {
  let calls = 0;
  const f = await fixture(async () => Response.json({ items: [] }));
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw new Error('fixture-secret'); };
  const plugins = await builtinPluginFixture(f.root, 'google-calendar', { fetcher: globalThis.fetch });
  globalThis.fetch = savedFetch;
  try {
    const result = await plugins.run('calendar_write_task', task, async () => true, signal());
    assert.equal(result.outcome, 'failed'); assert.equal(result.released, true);
    assert.equal((result.value as { effectMayHaveOccurred: boolean }).effectMayHaveOccurred, true);
    assert.equal((result.value as { retryable: boolean }).retryable, false);
    assert.equal(calls, 1); assert.ok(!JSON.stringify(result).includes('fixture-secret'));
  } finally { globalThis.fetch = savedFetch; await plugins.close(); await f.close(); }
});

test('an event can ask Google for a Meet link, and only events accept it', () => {
  const base = { action: 'create', calendarId: 'primary', summary: 'Reunião com Vasco', start: '2026-11-04T16:30:00+00:00', end: '2026-11-04T17:00:00+00:00', timeZone: 'Europe/Lisbon' };
  const plan = googleWritePlan('event', { ...base, meet: true });
  assert.equal(plan.url.searchParams.get('conferenceDataVersion'), '1');
  const request = (plan.body!.conferenceData as { createRequest: { requestId: string; conferenceSolutionKey: { type: string } } }).createRequest;
  assert.equal(request.conferenceSolutionKey.type, 'hangoutsMeet'); assert.match(request.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(googleWritePlan('event', { ...base, meet: false }).body!.conferenceData, undefined);
  assert.throws(() => googleWritePlan('event', { ...base, meet: 'yes' }), /meet must be true or false/);
  assert.throws(() => googleWritePlan('task', { action: 'create', taskListId: 'list', title: 'x', meet: true }), /Invalid Google write/);
  assert.equal(googleWritePlan('event', { action: 'update', calendarId: 'primary', itemId: 'event', etag: '"1"', meet: true }).method, 'PATCH', 'An existing event can gain a Meet link');
  const removal = googleWritePlan('event', { action: 'update', calendarId: 'primary', itemId: 'event', etag: '"1"', meet: false });
  assert.equal(removal.body!.conferenceData, null, 'Removing clears the conference');
  assert.equal(removal.url.searchParams.get('conferenceDataVersion'), '1', 'Google ignores conference changes without the version');
});
