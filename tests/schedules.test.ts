import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { firstDue, localInstant, nextDue } from '../apps/server/src/scheduling/time.ts';
import { parseScheduleSpec, type ScheduleSpec } from '../packages/protocol/src/schedules.ts';
import { parseConsequences } from '../packages/protocol/src/interpretation.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { ScheduleScheduler } from '../apps/server/src/scheduling/scheduler.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { startServer } from '../apps/server/src/http.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { nextReminderNotifications } from '../apps/desktop/src/reminder-delivery.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada schedules ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  const source = (content = 'Remind me on Friday at 10.') => {
    const commandId = randomUUID(); store.accept({ version: 1, conversationId: 'main', commandId, content }); return commandId;
  };
  return { directory, path, source, get store() { return store; }, reopen() { store.close(); store = new ConversationStore(path); }, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada schedules '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
const spec = (extra: Partial<ScheduleSpec> = {}): ScheduleSpec => ({ kind: 'reminder', text: 'Check the report.', localTime: '2026-09-30T10:00:00', timeZone: 'Europe/Lisbon', ...extra });

test('IANA wall-clock conversion preserves zones, rejects gaps and picks the earlier overlap instant', () => {
  assert.equal(firstDue(spec()), '2026-09-30T09:00:00.000Z');
  assert.equal(localInstant('2026-11-01T01:30:00', 'America/New_York'), Date.parse('2026-11-01T05:30:00Z'));
  assert.equal(localInstant('2026-03-08T02:30:00', 'America/New_York'), undefined);
  assert.throws(() => firstDue(spec({ localTime: '2026-03-08T02:30:00', timeZone: 'America/New_York' })), /clocks change/);
  assert.equal(firstDue(spec({ localTime: '2026-09-30T10:00:00', timeZone: 'Asia/Kathmandu' })), '2026-09-30T04:15:00.000Z');
  assert.throws(() => parseScheduleSpec(spec({ localTime: '2026-02-31T10:00:00' })), /explicit reminder/);
  assert.throws(() => parseScheduleSpec(spec({ timeZone: 'Not/AZone' })), /explicit reminder/);
});

test('daily, weekly and monthly recurrence keep the original wall time across DST and missed dates', () => {
  const daily = spec({ localTime: '2026-03-07T02:30:00', timeZone: 'America/New_York', recurrence: { frequency: 'daily', interval: 1 } });
  assert.equal(nextDue(daily, Date.parse('2026-03-07T07:30:00Z')), '2026-03-09T06:30:00.000Z');
  const weekly = spec({ localTime: '2026-10-24T10:00:00', recurrence: { frequency: 'weekly', interval: 1 } });
  assert.equal(nextDue(weekly, Date.parse('2026-10-24T09:00:00Z')), '2026-10-31T10:00:00.000Z');
  const monthly = spec({ localTime: '2026-01-31T10:00:00', recurrence: { frequency: 'monthly', interval: 1 } });
  assert.equal(nextDue(monthly, Date.parse('2026-01-31T10:00:00Z')), '2026-03-31T09:00:00.000Z');
  assert.equal(nextDue(monthly, Date.parse('2028-12-30T23:00:00Z')), '2028-12-31T10:00:00.000Z');
  const everyTwoDays = spec({ recurrence: { frequency: 'daily', interval: 2 } });
  assert.equal(nextDue(everyTwoDays, Date.parse('2026-10-05T09:00:00Z')), '2026-10-06T09:00:00.000Z');
  const longInterval = parseScheduleSpec(spec({ recurrence: { frequency: 'daily', interval: 400 } }));
  assert.equal(nextDue(longInterval, Date.parse(firstDue(longInterval))), '2027-11-04T10:00:00.000Z');
  assert.equal(nextDue(spec({ recurrence: { frequency: 'monthly', interval: Number.MAX_SAFE_INTEGER } }), Date.parse(firstDue(spec()))), null);
});

test('a retained deadline alone stays quiet; explicit scheduling commits once with source evidence', async () => {
  const f = await fixture();
  try {
    const deadline = f.source('The report is due Friday.'), request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: 'Interpret' }], tools: interpretationTools });
    f.store.interpretation.prepare(deadline, request);
    f.store.interpretation.commit(deadline, request.id, [{ kind: 'note', meaning: 'The report is due Friday.', span: { start: 0, end: 25, quote: 'The report is due Friday.' } }]);
    assert.deepEqual(f.store.schedules.page().items, []); assert.deepEqual(f.store.schedules.fire('2027-01-01T00:00:00Z'), []);
    const content = 'Remind me to check the report at 10 tomorrow.', owner = f.source(content), attempt = { ...request, id: randomUUID() };
    const consequences = [{ kind: 'schedule', spec: spec(), span: { start: 0, end: content.length, quote: content } }];
    f.store.interpretation.prepare(owner, attempt);
    const handling = f.store.interpretation.commit(owner, attempt.id, consequences);
    assert.equal(handling.status, 'handled'); assert.equal(f.store.schedules.page().items.length, 1); assert.equal(f.store.work.snapshot().tasks.length, 0);
    assert.deepEqual(f.store.interpretation.commit(owner, attempt.id, consequences), handling); assert.equal(f.store.schedules.page().items.length, 1);
    assert.throws(() => parseConsequences([{ ...consequences[0], span: { start: 0, end: content.length, quote: 'different source' } }], content), /evidence/);
  } finally { await f.close(); }
});

test('missed reminders survive restart and acknowledgment, with no duplicate firing', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), command = randomUUID(), source = f.source();
    const schedule = f.store.schedules.create(command, id, source, 'fixture', spec());
    assert.deepEqual(f.store.schedules.create(command, id, source, 'fixture', spec()), schedule);
    f.reopen(); assert.deepEqual(f.store.schedules.fire('2026-09-30T08:59:59Z'), []);
    const [delivery] = f.store.schedules.fire('2026-10-03T10:00:00Z'); assert.equal(delivery?.dueAt, '2026-09-30T09:00:00.000Z');
    assert.equal(f.store.schedules.get(id)?.status, 'completed'); f.reopen();
    assert.deepEqual(f.store.schedules.fire('2026-10-04T10:00:00Z'), []); assert.equal(f.store.schedules.reminders().length, 1);
    assert.deepEqual(f.store.schedules.currentReminders([delivery!.id]), [delivery]);
    assert.deepEqual(f.store.schedules.recentReminderPage(), { items: [delivery], nextCursor: null, order: 'recent' });
    assert.throws(() => f.store.schedules.currentReminders(['invalid']), /identities/);
    assert.deepEqual(f.store.schedules.acknowledge(delivery!.id), []); f.reopen(); assert.deepEqual(f.store.schedules.reminders(), []);
    assert.deepEqual(f.store.schedules.currentReminders([delivery!.id]), []);
  } finally { await f.close(); }
});

test('future tasks start atomically once; cancellation and pause preserve existing task controls', async () => {
  const f = await fixture();
  try {
    const source = f.source('Write the report at 10.'), id = randomUUID();
    const schedule = f.store.schedules.create(randomUUID(), id, source, 'fixture', spec({ kind: 'task', recurrence: { frequency: 'daily', interval: 1 } }));
    const paused = f.store.schedules.control(randomUUID(), { id, revision: schedule.revision, action: 'pause' });
    assert.deepEqual(f.store.schedules.fire('2026-10-03T10:00:00Z'), []);
    f.store.schedules.control(randomUUID(), { id, revision: paused.revision, action: 'resume' });
    const [occurrence] = f.store.schedules.fire('2026-10-03T10:00:00Z'); assert.ok(occurrence?.taskId);
    assert.equal(f.store.work.task(occurrence.taskId)?.model, 'fixture'); assert.equal(f.store.work.task(occurrence.taskId)?.sourceCommandId, source);
    assert.equal(f.store.schedules.get(id)?.nextDueAt, '2026-10-04T09:00:00.000Z');
    assert.equal(f.store.schedules.fire('2026-10-03T10:00:00Z').length, 0); f.reopen(); assert.equal(f.store.work.snapshot().tasks.length, 1);
    const current = f.store.schedules.get(id)!;
    f.store.schedules.control(randomUUID(), { id, revision: current.revision, action: 'cancel' });
    assert.equal(f.store.schedules.fire('2026-10-04T10:00:00Z').length, 0);
    const task = f.store.work.task(occurrence.taskId)!; assert.equal(task.intent, 'run');
    f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: task.revision }); assert.equal(f.store.work.task(task.id)?.intent, 'stop');
    assert.throws(() => f.store.schedules.control(randomUUID(), { id, revision: current.revision, action: 'resume' }), /changed/);
  } finally { await f.close(); }
});

test('an edit and cancellation immediately before firing win, and replay preserves their receipts', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), initial = f.store.schedules.create(randomUUID(), id, f.source(), 'fixture', spec());
    const command = randomUUID(), change = { id, revision: initial.revision, action: 'edit' as const, spec: spec({ text: 'Changed reminder.', localTime: '2026-10-02T10:00:00', timeZone: 'America/New_York' }) };
    const edited = f.store.schedules.control(command, change); assert.deepEqual(f.store.schedules.control(command, change), edited);
    assert.equal(edited.nextDueAt, '2026-10-02T14:00:00.000Z'); assert.equal(f.store.schedules.fire('2026-10-02T13:59:59Z').length, 0);
    f.store.schedules.control(randomUUID(), { id, revision: edited.revision, action: 'cancel' });
    assert.deepEqual(f.store.schedules.fire('2026-10-02T14:00:00Z'), []); f.reopen(); assert.deepEqual(f.store.schedules.fire('2026-10-04T00:00:00Z'), []);
  } finally { await f.close(); }
});

test('erasing owner evidence cancels and scrubs schedules, deliveries and command receipts', async () => {
  const f = await fixture();
  try {
    const source = f.source('Private schedule request.'), id = randomUUID(), command = randomUUID();
    f.store.schedules.create(command, id, source, 'fixture', spec({ text: 'Private reminder text.', recurrence: { frequency: 'daily', interval: 1 } }));
    f.store.schedules.fire('2026-09-30T10:00:00Z');
    const record = f.store.knowledge.input(source)!.source.recordId, plan = f.store.deletionPlan([record]);
    f.store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(f.store.schedules.get(id)?.status, 'cancelled'); assert.equal(f.store.schedules.get(id)?.text, 'Deleted context');
    assert.deepEqual(f.store.schedules.reminders(), []); assert.deepEqual(f.store.schedules.fire('2026-10-03T10:00:00Z'), []);
    const db = new Database(f.path, { readonly: true });
    try { assert.ok(!JSON.stringify(db.prepare('SELECT receipt FROM schedule_command').all()).includes('Private reminder')); }
    finally { db.close(); }
  } finally { await f.close(); }
});

test('erasing a later schedule edit clears reminder copies and tasks already started from it', async () => {
  for (const kind of ['reminder', 'task'] as const) {
    const f = await fixture();
    try {
      const interpret = (input: string, consequences: unknown[]) => {
        const owner = f.source(input), request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: 'Interpret' }], tools: interpretationTools });
        f.store.interpretation.prepare(owner, request);
        f.store.interpretation.commit(owner, request.id, consequences);
        return owner;
      };
      const original = 'Schedule the fixture.';
      interpret(original, [{ kind: 'schedule', spec: spec({ kind, recurrence: { frequency: 'daily', interval: 1 } }), span: { start: 0, end: original.length, quote: original } }]);
      const schedule = f.store.schedules.page().items[0]!, input = 'Use the private canary text.';
      const owner = interpret(input, [{ kind: 'schedule-control', scheduleId: schedule.id, revision: schedule.revision, action: 'edit', spec: spec({ kind, text: 'private canary 791', recurrence: { frequency: 'daily', interval: 1 } }), span: { start: 0, end: input.length, quote: input } }]);
      const [fired] = f.store.schedules.fire('2026-09-30T10:00:00Z'); assert.ok(fired);
      const record = f.store.knowledge.input(owner)!.source.recordId, plan = f.store.deletionPlan([record]);
      assert.deepEqual(plan.scheduleIds, [schedule.id]);
      if (kind === 'task') assert.ok(plan.taskIds.includes(fired.taskId!));
      f.store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
      assert.equal(f.store.schedules.get(schedule.id)?.status, 'cancelled');
      assert.deepEqual(f.store.schedules.fire('2026-10-03T10:00:00Z'), []);
      assert.deepEqual(f.store.schedules.reminders(), []);
      if (kind === 'task') assert.equal(f.store.work.task(fired.taskId!)?.goal, 'Deleted context');
      const db = new Database(f.path, { readonly: true });
      try { assert.ok(!JSON.stringify(db.prepare('SELECT spec FROM schedule UNION ALL SELECT receipt FROM schedule_command UNION ALL SELECT text FROM schedule_occurrence').all()).includes('private canary')); } finally { db.close(); }
    } finally { await f.close(); }
  }
});

test('memory restoration preserves schedule cancellation and already fired occurrence receipts', async () => {
  const f = await fixture();
  try {
    const source = f.source(), first = f.store.schedules.create(randomUUID(), randomUUID(), source, 'fixture', spec());
    const second = f.store.schedules.create(randomUUID(), randomUUID(), source, 'fixture', spec({ kind: 'task' }));
    const backup = join(f.directory, 'before.sqlite'), db = new Database(f.path);
    try { await db.backup(backup); } finally { db.close(); }
    f.store.schedules.control(randomUUID(), { id: first.id, revision: first.revision, action: 'cancel' });
    assert.equal(f.store.schedules.fire('2026-09-30T10:00:00Z').length, 1);
    f.store.restoreCheckpoint(randomUUID(), randomUUID(), backup);
    assert.equal(f.store.schedules.get(first.id)?.status, 'cancelled'); assert.equal(f.store.schedules.get(second.id)?.status, 'completed');
    assert.deepEqual(f.store.schedules.fire('2026-10-01T00:00:00Z'), []); assert.equal(f.store.work.snapshot().tasks.length, 1);
  } finally { await f.close(); }
});

test('scheduler resumes immediately, drains every due batch and suspends before further work', async () => {
  const f = await fixture();
  try {
    const source = f.source();
    for (let i = 0; i < 205; i++) f.store.schedules.create(randomUUID(), randomUUID(), source, 'fixture', spec({ text: `Reminder ${i}` }));
    const scheduleIds = new Set<string>(); let before: number | undefined;
    do { const page = f.store.schedules.page(before); assert.ok(page.items.length <= 50); for (const item of page.items) { assert.ok(!scheduleIds.has(item.id)); scheduleIds.add(item.id); } before = page.nextCursor ?? undefined; } while (before);
    assert.equal(scheduleIds.size, 205);
    assert.equal(f.store.schedules.fire('2026-09-30T10:00:00Z').length, 100);
    assert.equal(f.store.schedules.fire('2026-09-30T10:00:00Z').length, 100);
    assert.equal(f.store.schedules.fire('2026-09-30T10:00:00Z').length, 5);
    const seen = new Set<string>();
    for (;;) {
      const reminders = f.store.schedules.reminders(); if (!reminders.length) break;
      for (const reminder of reminders) { assert.ok(!seen.has(reminder.id)); seen.add(reminder.id); f.store.schedules.acknowledge(reminder.id); }
    }
    assert.equal(seen.size, 205);
    let calls = 0, changes = 0;
    const scheduler = new ScheduleScheduler(async () => { calls++; return []; }, () => { changes++; });
    scheduler.start(); await scheduler.suspend(); assert.equal(calls, 1); assert.equal(changes, 0);
    scheduler.resume(); await scheduler.close(); assert.equal(calls, 2); scheduler.start(); assert.equal(calls, 2);
  } finally { await f.close(); }
});

test('real HTTP scheduling exposes authenticated current state, owner controls and durable reminder acknowledgment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada schedules HTTP '));
  const seed = new Persistence(join(directory, 'ada.sqlite')); await seed.ready;
  const sourceCommandId = randomUUID(); await seed.accept({ version: 1, conversationId: 'main', commandId: sourceCommandId, content: 'Remind me to check the report.' });
  const schedule = await seed.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', spec({ localTime: '2020-09-30T10:00:00' }));
  const future = await seed.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', spec({ localTime: '2099-09-30T10:00:00' }));
  await seed.close();
  const server = await startServer(directory, { devices: { allowLoopback: true, port: 0, discover: async () => ({ name: 'Scheduling fixture', host: '127.0.0.1', devices: [] }) } });
  const endpoint = `http://127.0.0.1:${server.connection.port}/v1/schedules`;
  const request = async (body?: unknown, query = '') => {
    const response = await fetch(endpoint + query, { headers: { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
    return { status: response.status, value: await response.json() };
  };
  try {
    assert.equal((await fetch(endpoint)).status, 401);
    let state = await request(undefined, '?includeFinished=true');
    const until = Date.now() + 10000;
    while (!state.value.reminders.length) { assert.ok(Date.now() < until, 'The runtime scheduler must fire the retained reminder.'); await new Promise(resolve => setTimeout(resolve, 50)); state = await request(undefined, '?includeFinished=true'); }
    assert.equal(state.status, 200); assert.equal(state.value.reminders[0].scheduleId, schedule.id); assert.equal(state.value.items.length, 2);
    const currentQuery = `/deliveries?ids=${encodeURIComponent(JSON.stringify([state.value.reminders[0].id]))}`;
    assert.deepEqual((await request(undefined, currentQuery)).value, [state.value.reminders[0]]);
    assert.deepEqual((await request(undefined, '/reminders?order=recent')).value, { items: [state.value.reminders[0]], nextCursor: null, order: 'recent' });
    assert.equal((await request()).value.items.length, 1);
    const paused = await request({ commandId: randomUUID(), command: { id: future.id, revision: future.revision, action: 'pause' } });
    assert.equal(paused.status, 200); assert.equal(paused.value.status, 'paused');
    const stale = await request({ commandId: randomUUID(), command: { id: future.id, revision: future.revision, action: 'cancel' } }); assert.equal(stale.status, 409);
    const edited = await request({ commandId: randomUUID(), command: { id: future.id, revision: paused.value.revision, action: 'edit', spec: spec({ localTime: '2099-10-01T11:00:00', text: 'Updated reminder.' }) } });
    assert.equal(edited.status, 200); assert.equal(edited.value.text, 'Updated reminder.');
    assert.equal((await request({ acknowledge: state.value.reminders[0].id })).status, 200); assert.deepEqual((await request()).value.reminders, []);
    assert.deepEqual((await request(undefined, currentQuery)).value, []);
    const cancelled = await request({ commandId: randomUUID(), command: { id: future.id, revision: edited.value.revision, action: 'cancel' } }); assert.equal(cancelled.status, 200);
    assert.equal((await request({ commandId: randomUUID(), command: { id: future.id, revision: cancelled.value.revision, action: 'resume' } })).status, 409);
    assert.equal((await request({ acknowledge: 'not-an-id' })).status, 400);
  } finally {
    await server.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada schedules HTTP '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('205 unread reminders all reach the desktop delivery feed, survive restart and never block a later notification', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada schedules delivery ')), path = join(directory, 'ada.sqlite');
  const seed = new Persistence(path); await seed.ready;
  const sourceCommandId = randomUUID(); await seed.accept({ version: 1, conversationId: 'main', commandId: sourceCommandId, content: 'Explicit reminder backlog fixture.' });
  for (let i = 0; i < 205; i++) await seed.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', spec({ localTime: '2020-09-30T10:00:00', text: `Unread reminder ${i}` }));
  await seed.close();
  const server = await startServer(directory, { devices: false }), localPath = join(directory, 'desktop', 'input.json');
  let local = new LocalStateStore(localPath); await local.load();
  let client = new ConversationClient(local, async () => server.connection); client.start();
  const deadline = Date.now() + 15000, notified = new Set<string>();
  try {
    while (client.state().connection !== 'connected') { assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 20)); }
    // This is the same persisted claim function used immediately before Notification.show in the real desktop.
    while (notified.size < 205) {
      for (const reminder of await nextReminderNotifications(client, local)) { assert.ok(!notified.has(reminder.id), 'No duplicate notification dispatch.'); notified.add(reminder.id); }
      assert.ok(Date.now() < deadline, 'Unread reminders must not strand later delivery.'); await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.deepEqual(await nextReminderNotifications(client, local), []);
    const visible = new Set<string>(); let after: number | undefined;
    do { const page = await client.pendingReminders(after); assert.ok(page.items.length <= 50); for (const item of page.items) { assert.ok(!visible.has(item.id)); visible.add(item.id); } after = page.nextCursor ?? undefined; } while (after);
    assert.equal(visible.size, 205, 'All unread reminders remain reachable without dismissing earlier pages.');
    assert.equal((await client.schedules()).reminders.length, 50);
    await client.dispose(); local = new LocalStateStore(localPath); await local.load();
    client = new ConversationClient(local, async () => server.connection); client.start();
    while (client.state().connection !== 'connected') { assert.ok(Date.now() < deadline); await new Promise(resolve => setTimeout(resolve, 20)); }
    assert.deepEqual(await nextReminderNotifications(client, local), [], 'Persisted delivery cursor survives desktop restart.');
    const writer = new Persistence(path); await writer.ready;
    try { await writer.schedules('create', randomUUID(), randomUUID(), sourceCommandId, 'fixture', spec({ localTime: '2020-09-30T10:00:00', text: 'A later reminder behind the unread backlog.' })); }
    finally { await writer.close(); }
    let latest: Awaited<ReturnType<typeof nextReminderNotifications>> = [];
    while (!latest.length) { latest = await nextReminderNotifications(client, local); assert.ok(Date.now() < deadline); if (!latest.length) await new Promise(resolve => setTimeout(resolve, 20)); }
    assert.equal(latest.length, 1); assert.equal(latest[0]?.text, 'A later reminder behind the unread backlog.');
    assert.ok(!notified.has(latest[0]!.id)); assert.deepEqual(await nextReminderNotifications(client, local), []);
  } finally {
    await client.dispose(); await server.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada schedules delivery '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('explicit delivery sequences survive VACUUM and concurrent notification claims cannot duplicate a dispatch', async () => {
  const f = await fixture();
  try {
    const source = f.source();
    for (let i = 0; i < 3; i++) f.store.schedules.create(randomUUID(), randomUUID(), source, 'fixture', spec({ text: `Stable cursor ${i}` }));
    f.store.schedules.fire('2026-09-30T10:00:00Z');
    const before = f.store.schedules.deliveries(0);
    const db = new Database(f.path); try { db.exec('VACUUM'); } finally { db.close(); }
    assert.deepEqual(f.store.schedules.deliveries(0), before);
    const local = new LocalStateStore(join(f.directory, 'desktop', 'input.json')); await local.load();
    const client = { scheduleHost: () => 'fixture-server', reminderDeliveries: async (after = 0) => f.store.schedules.deliveries(after) };
    const claims = await Promise.all([nextReminderNotifications(client, local), nextReminderNotifications(client, local)]);
    assert.equal(claims.flat().length, 3); assert.equal(new Set(claims.flat().map(item => item.id)).size, 3);
    assert.deepEqual(await nextReminderNotifications(client, local), []);
    let host = 'original-server';
    const changing = { scheduleHost: () => host, reminderDeliveries: async () => { host = 'new-server'; return before; } };
    assert.deepEqual(await nextReminderNotifications(changing, local), []); assert.equal(local.read().reminderDeliveryCursors?.['new-server'], undefined);
  } finally { await f.close(); }
});
