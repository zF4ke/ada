import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { parseScheduleSpec, type Schedule, type ScheduleControl, type ScheduleOccurrence, type SchedulePage, type ScheduleSpec, type ReminderPage, type ReminderDeliveryPage } from '../../../../packages/protocol/src/schedules.ts';
import type { WorkStore } from '../work/store.ts';
import { firstDue, nextDue } from './time.ts';

const query = `SELECT schedule_id AS id,revision,source_command_id AS sourceCommandId,model,spec,status,next_due_at AS nextDueAt,created_at AS createdAt,updated_at AS updatedAt FROM schedule`;
type Row = Omit<Schedule, keyof ScheduleSpec> & { spec: string };
const decode = ({ spec, ...row }: Row): Schedule => ({ ...row, ...JSON.parse(spec) });
const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const conflict = (message: string): never => { throw new CommandError('conflict', message); };

/** Scheduling writes and task starts share one SQLite transaction. No timer performs an external action. */
export class ScheduleStore {
  constructor(private readonly db: Database.Database, private readonly work: WorkStore, private readonly clock = () => new Date()) {}
  get(id: string): Schedule | undefined { const row = this.db.prepare(`${query} WHERE schedule_id=?`).get(id) as Row | undefined; return row ? decode(row) : undefined; }
  private receipt<T>(commandId: string, value: unknown, apply: () => T): T {
    if (!uuid(commandId)) invalid('Invalid schedule command identity.');
    const fingerprint = createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const prior = this.db.prepare('SELECT fingerprint,receipt FROM schedule_command WHERE command_id=?').get(commandId) as { fingerprint: string; receipt: string } | undefined;
    if (prior) { if (prior.fingerprint !== fingerprint) conflict('That schedule command already has different content.'); return JSON.parse(prior.receipt) as T; }
    const result = apply();
    this.db.prepare('INSERT INTO schedule_command VALUES(?,?,?)').run(commandId, fingerprint, JSON.stringify(result));
    return result;
  }
  create(commandId: string, id: string, sourceCommandId: string, model: string, raw: unknown): Schedule {
    const spec = parseScheduleSpec(raw);
    if (!uuid(id) || !uuid(sourceCommandId) || typeof model !== 'string' || !model.trim() || model.length > 1000) invalid('Provide a schedule identity, owner input and model route.');
    return this.db.transaction(() => this.receipt(commandId, { id, sourceCommandId, model, spec }, () => {
      const source = this.db.prepare(`SELECT 1 FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
        JOIN payload p ON p.payload_id=r.content_payload_id WHERE c.command_id=? AND p.deleted_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM knowledge_erasure e WHERE e.record_id=r.record_id)`).get(sourceCommandId);
      if (!source) conflict('Schedule only an explicit retained owner request.');
      if (this.get(id)) conflict('That schedule already exists.');
      const now = this.clock().toISOString(), due = firstDue(spec);
      this.db.prepare("INSERT INTO schedule VALUES(?,1,?,?,?,'active',?,?,?)").run(id, sourceCommandId, model, JSON.stringify(spec), due, now, now);
      return this.get(id)!;
    }))();
  }
  control(commandId: string, command: ScheduleControl): Schedule {
    if (!command || !uuid(command.id) || !Number.isSafeInteger(command.revision) || command.revision < 1 || !['pause', 'resume', 'cancel', 'edit'].includes(command.action) || Object.keys(command).some(key => !['id', 'revision', 'action', 'spec'].includes(key))) invalid('Invalid schedule control.');
    const spec = command.action === 'edit' ? parseScheduleSpec(command.spec) : undefined;
    if (command.action !== 'edit' && command.spec !== undefined) invalid('Only an edit can replace a schedule.');
    return this.db.transaction(() => this.receipt(commandId, command, () => {
      const prior = this.get(command.id) ?? conflict('Unknown schedule.');
      if (prior.revision !== command.revision) conflict('The schedule changed. Refresh before editing it.');
      if (prior.status === 'cancelled') conflict('This schedule was cancelled. Create a new schedule.');
      if (prior.status === 'completed' && command.action !== 'edit' && command.action !== 'cancel') conflict('This schedule finished. Edit its time to schedule it again.');
      const status = command.action === 'pause' ? 'paused' : command.action === 'cancel' ? 'cancelled' : 'active';
      this.db.prepare('UPDATE schedule SET revision=revision+1,status=?,spec=?,next_due_at=?,updated_at=? WHERE schedule_id=?')
        .run(status, JSON.stringify(spec ?? this.spec(prior)), spec ? firstDue(spec) : prior.nextDueAt, this.clock().toISOString(), prior.id);
      return this.get(prior.id)!;
    }))();
  }
  private spec(schedule: Schedule): ScheduleSpec {
    return { kind: schedule.kind, text: schedule.text, localTime: schedule.localTime, timeZone: schedule.timeZone, ...(schedule.recurrence ? { recurrence: schedule.recurrence } : {}) };
  }
  page(before?: number, includeFinished = false): SchedulePage {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1) || typeof includeFinished !== 'boolean') invalid('Invalid schedule page.');
    const rows = this.db.prepare(`${query.replace('SELECT ', 'SELECT rowid AS cursor,')} WHERE (? IS NULL OR rowid<?) AND (?=1 OR status IN ('active','paused')) ORDER BY rowid DESC LIMIT 51`)
      .all(before ?? null, before ?? null, Number(includeFinished)) as (Row & { cursor: number })[];
    const reminders = this.reminderPage();
    return { items: rows.slice(0, 50).map(({ cursor: _cursor, ...row }) => decode(row)), nextCursor: rows.length > 50 ? rows[49]!.cursor : null,
      reminders: reminders.items, nextReminderCursor: reminders.nextCursor };
  }
  reminderPage(after = 0): ReminderPage {
    if (!Number.isSafeInteger(after) || after < 0) invalid('Invalid reminder cursor.');
    const rows = this.db.prepare(`SELECT delivery_sequence AS cursor,occurrence_id AS id,schedule_id AS scheduleId,due_at AS dueAt,fired_at AS firedAt,text,kind,task_id AS taskId,acknowledged_at AS acknowledgedAt
      FROM schedule_occurrence WHERE kind='reminder' AND acknowledged_at IS NULL AND delivery_sequence>? ORDER BY delivery_sequence LIMIT 51`).all(after) as (ScheduleOccurrence & { cursor: number })[];
    return { items: rows.slice(0, 50).map(({ cursor: _cursor, ...row }) => row), nextCursor: rows.length > 50 ? rows[49]!.cursor : null };
  }
  reminders(): ScheduleOccurrence[] { return this.reminderPage().items; }
  recentReminderPage(before?: number): ReminderPage {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) invalid('Invalid reminder cursor.');
    const rows = this.db.prepare(`SELECT delivery_sequence AS cursor,occurrence_id AS id,schedule_id AS scheduleId,due_at AS dueAt,fired_at AS firedAt,text,kind,task_id AS taskId,acknowledged_at AS acknowledgedAt
      FROM schedule_occurrence WHERE kind='reminder' AND acknowledged_at IS NULL AND delivery_sequence<? ORDER BY delivery_sequence DESC LIMIT 51`)
      .all(before ?? Number.MAX_SAFE_INTEGER) as (ScheduleOccurrence & { cursor: number })[];
    return { items: rows.slice(0, 50).reverse().map(({ cursor: _cursor, ...item }) => item), nextCursor: rows.length > 50 ? rows[49]!.cursor : null, order: 'recent' };
  }
  currentReminders(ids: string[]): ScheduleOccurrence[] {
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => !uuid(id))) invalid('Choose up to 100 reminder identities.');
    return this.db.prepare(`SELECT occurrence_id AS id,schedule_id AS scheduleId,due_at AS dueAt,fired_at AS firedAt,text,kind,task_id AS taskId,acknowledged_at AS acknowledgedAt
      FROM schedule_occurrence WHERE kind='reminder' AND acknowledged_at IS NULL AND occurrence_id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids)) as ScheduleOccurrence[];
  }
  /** Notification delivery advances independently from the owner's unread reminder pages. */
  deliveries(after = 0): ReminderDeliveryPage {
    if (!Number.isSafeInteger(after) || after < 0) invalid('Invalid reminder delivery cursor.');
    const rows = this.db.prepare(`SELECT delivery_sequence AS cursor,occurrence_id AS id,schedule_id AS scheduleId,due_at AS dueAt,fired_at AS firedAt,text,kind,task_id AS taskId,acknowledged_at AS acknowledgedAt
      FROM schedule_occurrence WHERE kind='reminder' AND acknowledged_at IS NULL AND delivery_sequence>? ORDER BY delivery_sequence LIMIT 100`).all(after) as (ScheduleOccurrence & { cursor: number })[];
    const latest = rows.at(-1)?.cursor ?? (this.db.prepare("SELECT coalesce(max(delivery_sequence),0) AS cursor FROM schedule_occurrence WHERE kind='reminder'").get() as { cursor: number }).cursor;
    return { items: rows, cursor: Math.max(after, latest) };
  }
  acknowledge(id: string) {
    if (!uuid(id)) invalid('Invalid reminder identity.');
    this.db.prepare('UPDATE schedule_occurrence SET acknowledged_at=coalesce(acknowledged_at,?) WHERE occurrence_id=?').run(this.clock().toISOString(), id);
    return this.reminders();
  }
  /** Catch up once per overdue schedule, then continue at its next future occurrence. */
  fire(now = this.clock().toISOString()) {
    if (typeof now !== 'string' || !Number.isFinite(Date.parse(now))) invalid('Invalid schedule clock.');
    now = new Date(now).toISOString();
    return this.db.transaction(() => {
      const rows = this.db.prepare(`${query} WHERE status='active' AND next_due_at<=? ORDER BY next_due_at,schedule_id LIMIT 100`).all(now) as Row[];
      const fired: ScheduleOccurrence[] = [];
      for (const row of rows) {
        const schedule = decode(row);
        const source = this.db.prepare(`SELECT 1 FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
          WHERE c.command_id=? AND p.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM knowledge_erasure e WHERE e.record_id=r.record_id)`).get(schedule.sourceCommandId);
        if (!source) { this.db.prepare("UPDATE schedule SET status='cancelled',next_due_at=NULL,revision=revision+1,updated_at=? WHERE schedule_id=?").run(now, schedule.id); continue; }
        // The oldest outstanding due slot is the durable identity for this catch-up delivery.
        const dueAt = schedule.nextDueAt!, id = randomUUID(), taskId = schedule.kind === 'task' ? randomUUID() : null;
        if (!this.db.prepare('SELECT 1 FROM schedule_occurrence WHERE schedule_id=? AND due_at=?').get(schedule.id, dueAt)) {
          if (taskId) this.work.apply({ kind: 'start', commandId: id, taskId, sourceCommandId: schedule.sourceCommandId, goal: schedule.text, model: schedule.model });
          this.db.prepare('INSERT INTO schedule_occurrence(occurrence_id,schedule_id,due_at,fired_at,text,kind,task_id,acknowledged_at) VALUES(?,?,?,?,?,?,?,NULL)').run(id, schedule.id, dueAt, now, schedule.text, schedule.kind, taskId);
          fired.push({ id, scheduleId: schedule.id, dueAt, firedAt: now, text: schedule.text, kind: schedule.kind, taskId, acknowledgedAt: null });
        }
        const due = nextDue(schedule, Date.parse(now));
        this.db.prepare("UPDATE schedule SET status=?,next_due_at=?,revision=revision+1,updated_at=? WHERE schedule_id=?").run(due ? 'active' : 'completed', due, now, schedule.id);
      }
      return fired;
    })();
  }
  eraseSources(recordIds: string[], scheduleIds: string[] = []) {
    if (!Array.isArray(recordIds) || recordIds.some(id => !uuid(id))) invalid('Invalid schedule source erasure.');
    if (!Array.isArray(scheduleIds) || scheduleIds.some(id => !uuid(id))) invalid('Invalid schedule erasure.');
    return this.db.transaction(() => {
      const now = this.clock().toISOString(), cancelled: string[] = [];
      const affected = new Set(scheduleIds);
      for (const recordId of recordIds) {
        const rows = this.db.prepare(`SELECT s.schedule_id AS id FROM schedule s JOIN input_command c ON c.command_id=s.source_command_id
          JOIN knowledge_revision r ON r.revision_id=c.source_revision_id WHERE r.record_id=?`).all(recordId) as { id: string }[];
        for (const { id } of rows) affected.add(id);
      }
      for (const id of affected) {
        this.db.prepare("UPDATE schedule SET spec=json_set(spec,'$.text','Deleted context'),status='cancelled',next_due_at=NULL,revision=revision+1,updated_at=? WHERE schedule_id=?").run(now, id);
        this.db.prepare("UPDATE schedule_occurrence SET text='Deleted context',acknowledged_at=coalesce(acknowledged_at,?) WHERE schedule_id=?").run(now, id);
        this.db.prepare("UPDATE schedule_command SET receipt=json_set(receipt,'$.text','Deleted context') WHERE json_extract(receipt,'$.id')=?").run(id);
        cancelled.push(id);
      }
      return cancelled;
    })();
  }
}
export type ScheduleMethod = keyof ScheduleStore;
export type ScheduleRequest = { [K in ScheduleMethod]: { method: K; args: Parameters<ScheduleStore[K]> } }[ScheduleMethod];
export function executeSchedule(store: ScheduleStore, request: ScheduleRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
