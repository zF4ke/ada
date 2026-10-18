import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { GoogleCalendar, googleReadScopes } from '../apps/server/src/work/google-calendar.ts';
import { protect } from '../apps/server/src/models/credentials.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

async function fixture(fetcher: typeof fetch, scopes: string[] | null = googleReadScopes) {
  const root = await mkdtemp(join(tmpdir(), 'Ada calendar access '));
  await writeFile(join(root, 'google-calendar.dpapi'), await protect('protect', Buffer.from(JSON.stringify({
    clientId: '1234567890-fixture.apps.googleusercontent.com', clientSecret: 'fixture-secret',
    access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now() + 3600000, ...(scopes ? { scopes } : {}),
  }))));
  return { root, calendar: new GoogleCalendar(root, fetcher), async close() {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true });
  } };
}

test('disabled Calendar API becomes a specific blocked state and a successful recheck clears it', async () => {
  let disabled = true;
  const f = await fixture(async () => disabled ? Response.json({ error: { code: 403,
    message: 'Do not expose fixture-secret or fixture-access from provider text.',
    errors: [{ reason: 'accessNotConfigured' }], details: [{ reason: 'SERVICE_DISABLED', metadata: { service: 'calendar-json.googleapis.com' } }] } }, { status: 403 }) : Response.json({ items: [] }));
  try {
    assert.equal((await f.calendar.state()).access, 'unverified');
    await assert.rejects(f.calendar.read('calendars', {}, new AbortController().signal), /Calendar API is disabled/);
    const blocked = await f.calendar.state();
    assert.equal(blocked.access, 'blocked'); assert.ok(blocked.checkedAt);
    assert.equal(blocked.setupUrl, 'https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/overview?project=1234567890');
    assert.equal(JSON.stringify(blocked).includes('fixture-'), false);
    disabled = false;
    const ready = await f.calendar.check();
    assert.equal(ready.access, 'ready'); assert.equal(ready.error, undefined); assert.equal(ready.setupUrl, undefined);
  } finally { await f.close(); }
});

test('legacy Calendar authorization keeps calendar reads and requests explicit Tasks permission', async () => {
  let requests = 0;
  const f = await fixture(async () => { requests++; return Response.json({ items: [] }); }, null);
  try {
    await f.calendar.read('calendars', {}, new AbortController().signal);
    await assert.rejects(f.calendar.read('task-lists', {}, new AbortController().signal), /Reconnect with Google.*Tasks access/);
    const state = await f.calendar.state();
    assert.equal(state.access, 'ready'); assert.equal(state.tasks?.access, 'permission-needed');
    assert.equal(requests, 1, 'Missing Tasks permission must not break Calendar or send unauthorized API requests.');
  } finally { await f.close(); }
});

test('Google Tasks pages use bounded read-only requests and preserve scheduled-day semantics', async () => {
  const calls: URL[] = [];
  const f = await fixture(async (url, options) => {
    assert.equal(options?.method, 'GET');
    calls.push(new URL(String(url)));
    return Response.json({ items: [{ id: 'fixture-task', title: 'BG Expansion fixture-secret', due: '2026-10-23T00:00:00.000Z' }], nextPageToken: 'more' });
  });
  try {
    await f.calendar.read('task-lists', { count: 2, pageToken: 'lists-page' }, new AbortController().signal);
    assert.equal(calls[0]?.origin, 'https://tasks.googleapis.com');
    assert.equal(calls[0]?.pathname, '/tasks/v1/users/@me/lists');
    const result = await f.calendar.read('tasks', { taskListId: 'list/with?symbols', count: 3, pageToken: 'task-page', includeCompleted: true,
      dueMin: '2026-10-01T00:00:00Z', dueMax: '2026-11-01T00:00:00Z' }, new AbortController().signal);
    assert.equal(calls[1]?.pathname, '/tasks/v1/lists/list%2Fwith%3Fsymbols/tasks');
    for (const [key, value] of Object.entries({ maxResults: '3', pageToken: 'task-page', showCompleted: 'true', showHidden: 'true', showDeleted: 'false', showAssigned: 'true', dueMin: '2026-10-01T00:00:00Z' })) assert.equal(calls[1]?.searchParams.get(key), value);
    assert.equal(result.nextPageToken, 'more'); assert.equal(result.scheduledDatePrecision, 'date-only');
    assert.match(result.dateMeaning!, /not a deadline/);
    assert.equal(result.items[0]?.due, '2026-10-23T00:00:00.000Z');
    assert.equal(result.items[0]?.title, 'BG Expansion [redacted]');
    await f.calendar.read('tasks', { taskListId: 'list' }, new AbortController().signal);
    assert.equal(calls[2]?.searchParams.has('dueMin'), false, 'An unfiltered read must include undated tasks.');
    assert.equal(calls[2]?.searchParams.get('showCompleted'), 'false');
    assert.equal(calls[2]?.searchParams.get('showHidden'), 'false');
    await assert.rejects(f.calendar.read('tasks', { taskListId: 'list', includeCompleted: 'yes' }, new AbortController().signal), /true or false/);
    await assert.rejects(f.calendar.read('tasks', { taskListId: 'list', dueMin: '2026-10-01T10:00:00' }, new AbortController().signal), /RFC3339/);
    assert.equal(calls.length, 3);
  } finally { await f.close(); }
});

test('task tools admit read resources, honor Stop and return actionable Tasks failures', async t => {
  let requests = 0, disabled = false;
  const fetcher: typeof fetch = async (url, options) => {
    assert.equal(options?.method, 'GET'); assert.equal(new URL(String(url)).origin, 'https://tasks.googleapis.com'); requests++;
    return disabled ? Response.json({ error: { details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 }) : Response.json({ items: [{ id: 'fixture', title: 'Synthetic task' }] });
  };
  t.mock.method(globalThis, 'fetch', fetcher);
  const f = await fixture(fetcher), tools = new LocalTools(f.root), signal = new AbortController().signal;
  try {
    const args = { taskListId: 'fixture-list', count: 10 };
    assert.deepEqual(await tools.prepare('fixture-task', 'calendar_tasks', args), [{ key: 'google/calendar', mode: 'read' }]);
    assert.equal((await tools.execute('fixture-task', 'stopped', 'calendar_tasks', args, signal, async () => false)).outcome, 'cancelled');
    assert.equal(requests, 0);
    for (const [name, value] of [['calendar_task_lists', { count: 10 }], ['calendar_tasks', args]] as const) {
      assert.equal((await tools.execute('fixture-task', name, name, value, signal, async () => true)).outcome, 'succeeded');
    }
    disabled = true;
    const failed = await tools.execute('fixture-task', 'disabled', 'calendar_tasks', args, signal, async () => true);
    assert.equal(failed.outcome, 'failed');
    assert.deepEqual(failed.value, { error: "Google Tasks API is disabled for this OAuth client's project. Enable it in Google Cloud, then choose Check access.",
      code: 'api_disabled', retryable: false, setupUrl: 'https://console.cloud.google.com/apis/api/tasks.googleapis.com/overview?project=1234567890' });
  } finally { await tools.close(); await f.close(); }
});

test('a disabled Tasks API does not overwrite successful Calendar access', async () => {
  const f = await fixture(async url => String(url).includes('tasks.googleapis.com') ? Response.json({ error: { details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 }) : Response.json({ items: [] }));
  try {
    const state = await f.calendar.check();
    assert.equal(state.access, 'ready'); assert.equal(state.tasks?.access, 'blocked');
    assert.match(state.tasks?.error ?? '', /Google Tasks API is disabled/);
    assert.equal(state.tasks?.setupUrl, 'https://console.cloud.google.com/apis/api/tasks.googleapis.com/overview?project=1234567890');
    assert.equal(state.error, undefined);
  } finally { await f.close(); }
});

test('a rejected cached access token refreshes once before retrying the same read', async () => {
  const calls: string[] = [];
  const f = await fixture(async (url, options) => {
    calls.push(String(url));
    if (String(url).includes('/token')) return Response.json({ token_type: 'Bearer', access_token: 'fresh-access', expires_in: 3600 });
    return options?.headers && (options.headers as Record<string, string>).Authorization === 'Bearer fresh-access'
      ? Response.json({ items: [] }) : Response.json({ error: { errors: [{ reason: 'authError' }] } }, { status: 401 });
  });
  try {
    await f.calendar.read('calendars', {}, new AbortController().signal);
    assert.equal(calls.length, 3); assert.equal(calls.filter(url => url.includes('/token')).length, 1);
  } finally { await f.close(); }
});

for (const [reason, status, expected] of [
  ['insufficientPermissions', 403, /read-only permissions/],
  ['rateLimitExceeded', 403, /rate limit/],
  ['notFound', 404, /not found or is not shared/],
] as const) test(`Calendar read explains ${reason} without leaking provider text`, async () => {
  const f = await fixture(async () => Response.json({ error: { message: 'fixture-secret', errors: [{ reason }] } }, { status }));
  try { await assert.rejects(f.calendar.read('calendars', {}, new AbortController().signal), expected);
    assert.equal(JSON.stringify(await f.calendar.state()).includes('fixture-secret'), false);
  } finally { await f.close(); }
});
