import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ReminderDelivery } from '../apps/desktop/src/reminder-delivery.ts';
import { showNativeNotice, type NativeNoticeResult } from '../apps/desktop/src/native-notices.ts';
import { defaultAlerts, type AlertPreferences } from '../packages/protocol/src/desktop-alerts.ts';
import type { ScheduleOccurrence } from '../packages/protocol/src/schedules.ts';

async function fixture(run: (local: LocalStateStore, path: string) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'Ada reminder delivery ')), path = join(folder, 'local.json');
  try { const local = new LocalStateStore(path); await local.load(); await run(local, path); }
  finally { assert.equal(dirname(resolve(folder)), resolve(tmpdir())); assert.ok(basename(folder).startsWith('Ada reminder delivery ')); await rm(folder, { recursive: true, force: true }); }
}
function feed() {
  const occurrence: ScheduleOccurrence & { cursor: number } = { id: randomUUID(), scheduleId: randomUUID(), text: 'Fixture reminder.',
    dueAt: new Date(0).toISOString(), firedAt: new Date(0).toISOString(), kind: 'reminder', taskId: null, acknowledgedAt: null, cursor: 1 };
  return { occurrence, client: { scheduleHost: () => 'fixture', reminderDeliveries: async (after = 0) => ({ items: after < 1 ? [occurrence] : [], cursor: Math.max(1, after) }),
    currentReminders: async (ids: string[]) => ids.includes(occurrence.id) ? [occurrence] : [] } };
}

test('reminders claim sound and native delivery once across concurrent polls and restart', () => fixture(async (local, path) => {
  const { client, occurrence } = feed(), sounds: AlertPreferences[] = [], notices: ScheduleOccurrence[] = [];
  const create = (store: LocalStateStore) => new ReminderDelivery(client, store, () => true, prefs => sounds.push(prefs), async item => { notices.push(item); return { status: 'sent' }; });
  let delivery = create(local); await Promise.all([delivery.poll(), delivery.poll()]);
  assert.deepEqual(notices.map(item => item.id), [occurrence.id]); assert.equal(sounds.length, 1); assert.deepEqual(sounds[0], defaultAlerts);
  const restored = new LocalStateStore(path); await restored.load(); delivery = create(restored); await delivery.poll();
  assert.equal(notices.length, 1); assert.equal(sounds.length, 1); assert.deepEqual(restored.read().reminderDelivery?.fixture, []);
}));

test('unsupported native delivery remains pending through restart without replaying sound', () => fixture(async (local, path) => {
  const { client } = feed(); let supported = false, sounds = 0, notices = 0;
  const create = (store: LocalStateStore) => new ReminderDelivery(client, store, () => supported, () => sounds++, async () => { notices++; return { status: 'sent' }; });
  await create(local).poll(); assert.equal(sounds, 1); assert.equal(notices, 0);
  assert.equal(local.read().reminderDelivery?.fixture?.[0]?.native, 'unsupported');
  assert.equal(local.read().reminderDelivery?.fixture?.[0]?.attempts, 0);
  const restored = new LocalStateStore(path); await restored.load(); const delivery = create(restored); await delivery.poll();
  supported = true; await delivery.poll(); assert.equal(notices, 1); assert.equal(sounds, 1);
}));

test('known native failures retry with bounded backoff and never replay the sound', () => fixture(async local => {
  const { client } = feed(); let now = 0, sounds = 0, notices = 0;
  const delivery = new ReminderDelivery(client, local, () => true, () => sounds++, async () => { notices++; return { status: 'failed', error: 'Platform unavailable.' }; }, () => now);
  await delivery.poll(); await delivery.poll(); assert.equal(notices, 1);
  now = 2000; await delivery.poll(); assert.equal(notices, 2);
  now = 12000; await delivery.poll(); now = 999999; await delivery.poll();
  assert.equal(notices, 3); assert.equal(sounds, 1); assert.equal(local.read().reminderDelivery?.fixture?.[0]?.error, 'Platform unavailable.');
  assert.equal(local.read().reminderDelivery?.fixture?.[0]?.attempts, 3);
}));

test('uncertain native delivery stays claimed across restart', () => fixture(async (local, path) => {
  const { client } = feed(); let notices = 0;
  const create = (store: LocalStateStore) => new ReminderDelivery(client, store, () => true, () => {}, async () => { notices++; return { status: 'uncertain', error: 'No native receipt.' }; });
  await create(local).poll(); const restored = new LocalStateStore(path); await restored.load(); await create(restored).poll();
  assert.equal(notices, 1); assert.equal(restored.read().reminderDelivery?.fixture?.[0]?.native, 'sending');
}));

test('reminders honor independent notification and sound preferences', () => fixture(async local => {
  for (const preferences of [
    { ...defaultAlerts, muted: true }, { ...defaultAlerts, volume: 0 }, { ...defaultAlerts, messageSound: 'none' as const },
    { ...defaultAlerts, messages: false }, { ...defaultAlerts, messages: false, muted: true },
  ]) {
    const { client } = feed(); let sounds = 0, notices = 0;
    const host = randomUUID(); client.scheduleHost = () => host;
    await local.change(state => ({ ...state, alertPreferences: preferences }));
    await new ReminderDelivery(client, local, () => true, () => sounds++, async () => { notices++; return { status: 'sent' }; }).poll();
    assert.equal(sounds, !preferences.muted && preferences.volume > 0 && preferences.messageSound !== 'none' ? 1 : 0);
    assert.equal(notices, preferences.messages ? 1 : 0);
  }
}));

test('failed queue persistence cannot produce a notification or sound', () => fixture(async local => {
  const { client } = feed(); let effects = 0;
  local.change = async () => { throw Error('Disk unavailable'); };
  await assert.rejects(new ReminderDelivery(client, local, () => true, () => effects++, async () => { effects++; return { status: 'sent' }; }).poll(), /Disk/);
  assert.equal(effects, 0);
}));

test('a server change during polling cannot deliver another server reminder', () => fixture(async local => {
  const { client } = feed(), read = client.reminderDeliveries; let host = 'first', effects = 0;
  client.scheduleHost = () => host;
  client.reminderDeliveries = async after => { const result = await read(after); host = 'second'; return result; };
  await new ReminderDelivery(client, local, () => true, () => effects++, async () => { effects++; return { status: 'sent' }; }).poll();
  assert.equal(effects, 0); assert.equal(local.read().reminderDeliveryCursors?.second, undefined);
}));

test('separate coordinators share durable sound and native claims', () => fixture(async local => {
  const { client } = feed(); let sounds = 0, notices = 0;
  const create = () => new ReminderDelivery(client, local, () => true, () => sounds++, async () => { notices++; return { status: 'sent' }; });
  await Promise.all([create().poll(), create().poll()]); assert.equal(sounds, 1); assert.equal(notices, 1);
}));

test('acknowledged or erased reminders cannot retry a retained native failure', () => fixture(async local => {
  const { client } = feed(); let notices = 0, now = 0;
  const delivery = new ReminderDelivery(client, local, () => true, () => {}, async () => { notices++; return { status: 'failed', error: 'Unavailable' }; }, () => now);
  await delivery.poll(); client.currentReminders = async () => []; now = 2000;
  await delivery.poll(); assert.equal(notices, 1); assert.deepEqual(local.read().reminderDelivery?.fixture, []);
}));

test('late native failure after admission retries within the same limit without repeating sound', () => fixture(async local => {
  const { client } = feed(); let now = 0, notices = 0, sounds = 0;
  const failures: ((error: string) => Promise<void>)[] = [];
  const delivery = new ReminderDelivery(client, local, () => true, () => sounds++, async (_item, failed) => { notices++; failures.push(failed); return { status: 'sent' }; }, () => now);
  await delivery.poll(); assert.deepEqual(local.read().reminderDelivery?.fixture, []);
  await failures[0]!('Windows rejected delivery after admission.');
  assert.equal(local.read().reminderDelivery?.fixture?.[0]?.native, 'failed');
  await delivery.poll(); assert.equal(notices, 1);
  now = 2000; await delivery.poll(); assert.equal(notices, 2);
  await failures[0]!('Stale callback'); assert.deepEqual(local.read().reminderDelivery?.fixture, [], 'An older attempt cannot replace a newer receipt.');
  await failures[1]!('Second native rejection'); now = 12000; await delivery.poll(); assert.equal(notices, 3);
  await failures[2]!('Third native rejection'); now = 999999; await delivery.poll();
  assert.equal(notices, 3); assert.equal(sounds, 1); assert.equal(local.read().reminderDelivery?.fixture?.[0]?.attempts, 3);
}));

test('late failure racing the admission receipt remains durable', () => fixture(async local => {
  const { client } = feed();
  const delivery = new ReminderDelivery(client, local, () => true, () => {}, async (_item, failed) => {
    void failed('Rejected immediately after admission.'); return { status: 'sent' };
  });
  await delivery.poll(); await local.flush();
  assert.equal(local.read().reminderDelivery?.fixture?.[0]?.native, 'failed');
}));

test('native notifier distinguishes asynchronous admission, explicit failure and uncertainty', async () => {
  const fake = (outcome: 'show' | 'failed' | 'none') => {
    const emitter = new EventEmitter();
    return Object.assign(emitter, { show() { if (outcome !== 'none') queueMicrotask(() => emitter.emit(outcome, {}, 'Rejected by Windows')); } });
  };
  const create = (outcome: 'show' | 'failed' | 'none') => () => fake(outcome) as unknown as Parameters<typeof showNativeNotice>[0] extends () => infer T ? T : never;
  assert.deepEqual(await showNativeNotice(create('show')), { status: 'sent' });
  assert.deepEqual(await showNativeNotice(create('failed')), { status: 'failed', error: 'Rejected by Windows' });
  const timed: NativeNoticeResult = await showNativeNotice(create('none'), 5); assert.equal(timed.status, 'uncertain');
  assert.equal((await showNativeNotice(() => { throw Error('Creation failed'); })).status, 'failed');
});

test('native notifier preserves explicit failures after show or an uncertain deadline', async () => {
  const failures: string[] = [], emitter = new EventEmitter();
  const notice = Object.assign(emitter, { show() { queueMicrotask(() => emitter.emit('show')); } });
  const create = () => notice as unknown as ReturnType<Parameters<typeof showNativeNotice>[0]>;
  assert.deepEqual(await showNativeNotice(create, 10000, error => failures.push(error)), { status: 'sent' });
  emitter.emit('failed', {}, 'Rejected after show'); assert.deepEqual(failures, ['Rejected after show']);
  const delayed = new EventEmitter(), delayedNotice = Object.assign(delayed, { show() {} });
  assert.equal((await showNativeNotice(() => delayedNotice as unknown as ReturnType<Parameters<typeof showNativeNotice>[0]>, 5, error => failures.push(error))).status, 'uncertain');
  delayed.emit('failed', {}, 'Explicit rejection after timeout');
  assert.deepEqual(failures, ['Rejected after show', 'Explicit rejection after timeout']);
});
