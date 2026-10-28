import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesktopAlerts, type DesktopAlert } from '../apps/desktop/src/desktop-alerts.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { defaultAlerts, parseAlertPreferences } from '../packages/protocol/src/desktop-alerts.ts';
import type { ConversationEvent, Snapshot } from '../packages/protocol/src/index.ts';
import { badgeLabel } from '../apps/desktop/src/unread-badge.ts';
const snapshot = (sequence = 10, extra = {}) => ({ sequence, tasks: [], handling: [], ...extra }) as unknown as Snapshot;
const task = (sequence: number, id = 'task', extra = {}) => ({ kind: 'task.changed', sequence, task: { id, goal: 'Find an answer', status: 'completed', ...extra } }) as unknown as ConversationEvent;
const reply = (sequence: number, texts = ['Answer'], extra = {}) => ({ kind: 'input.handled', sequence, handling: { commandId: 'command', consequences: texts.map(text => ({ kind: 'reply', text })), ...extra } }) as unknown as ConversationEvent;
const question = (sequence: number, id = 'task', questionId = 'question', extra = {}) => task(sequence, id, {
  status: 'waiting', revision: sequence, intent: 'run',
  continuation: { ownerQuestionId: questionId, ownerQuestion: 'Which calendar should I connect?', ownerQuestionMode: 'text' }, ...extra,
});
async function fixture(work: (local: LocalStateStore, path: string) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), 'ada-alert-test-'));
  try { const path = join(folder, 'local.json'); const local = new LocalStateStore(path); await local.load(); await work(local, path); }
  finally { await rm(folder, { recursive: true, force: true }); }
}
test('historical baseline and old events never replay', async () => fixture(async local => {
  const delivered: DesktopAlert[] = []; const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  await alerts.event('host', reply(1));
  await alerts.seed('host', snapshot(10, { tasks: [{ id: 'old', status: 'completed' }], handling: [{ commandId: 'command', consequences: [{ kind: 'reply', text: 'Old' }] }] }));
  await alerts.event('host', task(9)); await alerts.event('host', task(11, 'old')); await alerts.event('host', reply(12));
  assert.deepEqual(delivered, []);
}));
test('new consequence ordinals alert once and survive restart', async () => fixture(async (local, path) => {
  const delivered: DesktopAlert[] = []; const make = (store: LocalStateStore) => new DesktopAlerts(store, () => false, alert => delivered.push(alert), () => {});
  let alerts = make(local); await alerts.seed('host', snapshot());
  await alerts.event('host', reply(11)); await alerts.event('host', reply(12, ['Answer', 'More findings']));
  assert.equal(delivered.length, 2); assert.equal(local.read().alertLedger?.host?.unread, 2);
  const restored = new LocalStateStore(path); await restored.load(); alerts = make(restored);
  await alerts.seed('host', snapshot(12)); await alerts.event('host', reply(13, ['Answer', 'More findings']));
  assert.equal(delivered.length, 2); assert.equal(restored.read().alertLedger?.host?.unread, 2);
}));
test('owner questions deliver sound alerts and unread badges once per question, including choice questions', async () => fixture(async (local, path) => {
  const delivered: DesktopAlert[] = [], badges: number[] = [];
  const make = (store: LocalStateStore) => new DesktopAlerts(store, () => false, alert => delivered.push(alert), count => badges.push(count));
  let alerts = make(local); await alerts.seed('host', snapshot());
  await alerts.event('host', question(11)); await alerts.event('host', question(12));
  assert.deepEqual(delivered, [{ kind: 'tasks', text: 'Which calendar should I connect?', question: true }]);
  assert.equal(badges.at(-1), 1);
  const restored = new LocalStateStore(path); await restored.load(); alerts = make(restored);
  await alerts.seed('host', snapshot(12)); await alerts.event('host', question(13));
  assert.equal(delivered.length, 1);
  await alerts.event('host', question(14, 'task', 'another', { continuation: { ownerQuestionId: 'another', ownerQuestion: 'Which account?', ownerQuestionMode: 'single', ownerQuestionOptions: [{ label: 'Personal' }, { label: 'Work' }] } }));
  assert.equal(delivered.length, 2); assert.equal(badges.at(-1), 2);
  await alerts.event('host', task(15));
  assert.equal(delivered.length, 3); assert.equal(delivered[2]?.question, undefined);
}));
test('baseline owner questions do not replay and unrelated waiting states stay quiet', async () => fixture(async local => {
  const delivered: DesktopAlert[] = []; const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  const waiting = question(10) as Extract<ConversationEvent, { kind: 'task.changed' }>;
  await alerts.seed('host', snapshot(10, { tasks: [waiting.task] }));
  await alerts.event('host', question(11));
  await alerts.event('host', task(12, 'resource', { status: 'waiting', waitReason: 'Waiting for shell' }));
  await alerts.event('host', question(13, 'review', 'review-question', { purpose: 'memory-review' }));
  await alerts.event('host', question(14, 'paused', 'paused-question', { intent: 'pause' }));
  await alerts.event('host', question(15, 'stopped', 'stopped-question', { intent: 'stop' }));
  assert.deepEqual(delivered, []);
  await alerts.event('host', question(16, 'child', 'child-question', { parentId: 'parent' }));
  assert.equal(delivered.length, 1);
}));
test('completion and tailored reply coalesce in either arrival order', async () => fixture(async local => {
  for (const taskFirst of [true, false]) {
    const host = String(taskFirst), delivered: DesktopAlert[] = [];
    const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
    await alerts.seed(host, snapshot());
    const mapped = { taskReplies: [{ ordinal: 0, taskId: 'task' }] };
    await alerts.event(host, taskFirst ? task(11) : reply(11, ['Tailored'], mapped));
    await alerts.event(host, taskFirst ? reply(12, ['Tailored'], mapped) : task(12));
    assert.equal(delivered.length, 1); assert.equal(delivered[0]?.kind, 'tasks');
  }
}));
test('foreground clears unread, hidden alerts persist per host', async () => fixture(async local => {
  let foreground = false; const badges: number[] = [];
  const alerts = new DesktopAlerts(local, () => foreground, () => {}, count => badges.push(count));
  await alerts.seed('one', snapshot()); await alerts.seed('two', snapshot());
  await alerts.event('one', reply(11)); await alerts.event('two', reply(11));
  await alerts.read('one'); assert.equal(local.read().alertLedger?.one?.unread, 0); assert.equal(local.read().alertLedger?.two?.unread, 1);
  foreground = true; await alerts.seed('two', snapshot(11)); assert.equal(local.read().alertLedger?.two?.unread, 0);
  await alerts.event('two', reply(12, ['Answer', 'New'])); assert.equal(badges.at(-1), 0);
}));
test('children, memory reviews, stopped and deleted replies do not alert', async () => fixture(async local => {
  const delivered: DesktopAlert[] = []; const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  await alerts.seed('host', snapshot()); await alerts.event('host', task(11, 'child', { parentId: 'root' }));
  await alerts.event('host', task(12, 'review', { purpose: 'memory-review' }));
  await alerts.event('host', reply(13, ['Stopped'], { stopped: true })); await alerts.event('host', reply(14, ['Deleted'], { deleted: true }));
  assert.deepEqual(delivered, []);
}));
test('alert writes preserve drafts, outbox, reminder and insight state', async () => fixture(async local => {
  await local.saveDraft('Unsent draft'); await local.submit('Queued question');
  await local.change(state => ({ ...state, reminderDeliveryCursors: { host: 20 }, insightClientId: '11111111-1111-1111-1111-111111111111', alertPreferences: { ...defaultAlerts, muted: true, tasks: false } }));
  const before = local.read(); let seen: unknown;
  const alerts = new DesktopAlerts(local, () => false, (_alert, preferences) => { seen = preferences; }, () => {});
  await alerts.seed('host', snapshot()); await alerts.event('host', task(11));
  const after = local.read(); assert.equal(after.draft, before.draft); assert.deepEqual(after.outbox, before.outbox); assert.deepEqual(after.reminderDeliveryCursors, before.reminderDeliveryCursors); assert.equal(after.insightClientId, before.insightClientId); assert.deepEqual(seen, before.alertPreferences);
}));
test('failed persistence cannot emit or claim an alert', async () => fixture(async local => {
  const delivered: DesktopAlert[] = []; const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  await alerts.seed('host', snapshot()); const change = local.change.bind(local);
  local.change = async () => { throw Error('Disk failure'); };
  await assert.rejects(alerts.event('host', task(11)), /Disk failure/); assert.deepEqual(delivered, []);
  local.change = change; await alerts.event('host', task(11)); assert.equal(delivered.length, 1);
}));
test('queued duplicate events emit once', async () => fixture(async local => {
  const delivered: DesktopAlert[] = []; const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  await alerts.seed('host', snapshot()); await Promise.all([alerts.event('host', reply(11)), alerts.event('host', reply(11)), alerts.event('host', reply(12))]); assert.equal(delivered.length, 1);
}));
test('failed task and its follow-through share one alert claim', async () => fixture(async local => {
  const delivered: DesktopAlert[] = [];
  const alerts = new DesktopAlerts(local, () => false, alert => delivered.push(alert), () => {});
  await alerts.seed('host', snapshot());
  await alerts.event('host', task(11, 'failed', { status: 'failed' }));
  await alerts.event('host', reply(12, ['Explain the failure'], { taskReplies: [{ ordinal: 0, taskId: 'failed' }] }));
  assert.equal(delivered.length, 1); assert.equal(delivered[0]?.failed, true);
  await alerts.event('host', task(13, 'paused', { intent: 'pause' }));
  await alerts.event('host', task(14, 'stopped', { intent: 'stop' }));
  assert.equal(delivered.length, 1);
}));

test('preference validation keeps sounds and reminder popups independent and migrates banner switches', () => {
  assert.deepEqual(parseAlertPreferences({ ...defaultAlerts, reminders: false, taskSound: 'pulse', messageSound: 'none', volume: 0 }), { ...defaultAlerts, reminders: false, taskSound: 'pulse', messageSound: 'none', volume: 0 });
  const { reminders: _, ...legacy } = defaultAlerts;
  assert.deepEqual(parseAlertPreferences({ ...legacy, tasks: true, messages: false }), { ...defaultAlerts, reminders: false });
  assert.deepEqual(parseAlertPreferences({ ...legacy, tasks: false }), defaultAlerts);
  assert.throws(() => parseAlertPreferences({ ...legacy, messages: 'yes' }));
  for (const bad of [{ volume: NaN }, { volume: Infinity }, { volume: -1 }, { volume: 101 }, { muted: 'yes' }, { taskSound: 'other' }, { reminders: 1 }, { unknown: true }]) assert.throws(() => parseAlertPreferences({ ...defaultAlerts, ...bad }));
});
test('taskbar badge counts stay legible at sixteen pixels', () => {
  assert.deepEqual([1, 2.7, 9, 10, 100].map(badgeLabel), ['1', '2', '9', '9+', '9+']);
});
