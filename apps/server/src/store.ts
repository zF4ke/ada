import { currentStorageSchema } from '../../../packages/protocol/src/storage-schema.ts';
import { dismissalPolicy } from '../../../packages/protocol/src/dismissal.ts';
import type { Task } from '../../../packages/protocol/src/work.ts';
import { KnowledgeExperience } from './knowledge/experience.ts';
import { KnowledgeDeletion } from './knowledge/deletion.ts';
import { CheckpointRestoration } from './restore.ts';
import { summarizeCosts } from './models/costs.ts';
import type Database from 'better-sqlite3';
import { openDatabase } from './security/database.ts';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CommandError, parseInput, type InputAcceptedEvent, type ConversationEvent, type InputCommand, type RuntimeInfo, type Snapshot } from '../../../packages/protocol/src/index.ts';
import type { ModelAttempt, ModelConfiguration } from '../../../packages/protocol/src/models.ts';
import { nativeAccountingOnly } from './models/native-accounting.ts';
import { WorkStore } from './work/store.ts';
import { desktopTaskSnapshot, presentTask } from './work/presentation.ts';
import { taskClock } from './work/task-clock.ts';
import { InterpretationStore } from './conversation/store.ts';
import { KnowledgeStore } from './knowledge/store.ts';
import { KnowledgeSearch } from './knowledge/search.ts';
import { KnowledgeContext } from './knowledge/activation.ts';
import { KnowledgeImportStore } from './knowledge/import-store.ts';
import { RecallStore } from './knowledge/recall-store.ts';
import { KnowledgeIndex } from './knowledge/index-store.ts';
import { ToolkitStore } from './toolkit/store.ts';
import { KnowledgeTransfer } from './knowledge/transfer.ts';
import { AccountingStore } from './models/accounting-store.ts';
import { MemoryReviewJobs } from './knowledge/review-jobs.ts';
import { ScheduleStore } from './scheduling/store.ts';
import { MemoryInsights } from './knowledge/insights.ts';
import { publicHandling } from './conversation/handling-presentation.ts';
import { compactDatabaseCopy } from './work/journal-compaction.ts';
import { convertContextPage, collectContextGarbage } from './context-storage.ts';
import { closeWithContextReclamation, recoverContextReclamation, finishContextReclamation } from './context-reclamation.ts';

const hash = (content: string) => createHash('sha256').update(content).digest('hex');
const eventQuery = `SELECT e.sequence, c.command_id AS commandId, c.received_at AS receivedAt,
  'pending' AS handling, e.kind, p.inline_text AS content, json_extract(r.attributes_json,'$.attachments') AS attachments
  FROM client_event e JOIN input_command c USING(command_id)
  JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
  JOIN payload p ON p.payload_id=r.content_payload_id`;
function decodeInput(row: InputAcceptedEvent): InputAcceptedEvent {
  const { attachments, ...rest } = row;
  return { ...rest, ...(typeof attachments === 'string' ? { attachments: JSON.parse(attachments) } : {}) };
}

/** Owns short, atomic writes. The server invokes this only on its persistence worker. */
export class ConversationStore {
  private readonly database: Database.Database;
  readonly runtime: RuntimeInfo;
  readonly work: WorkStore;
  readonly interpretation: InterpretationStore;
  readonly knowledge: KnowledgeStore;
  readonly search: KnowledgeSearch;
  readonly context: KnowledgeContext;
  readonly indexing: KnowledgeIndex;
  readonly recall: RecallStore;
  readonly importing: KnowledgeImportStore;
  readonly experience: KnowledgeExperience;
  readonly toolkit: ToolkitStore;
  readonly transfer: KnowledgeTransfer;
  readonly accounting: AccountingStore;
  readonly reviews: MemoryReviewJobs;
  readonly schedules: ScheduleStore;
  readonly insights: MemoryInsights;

  constructor(private readonly path: string, migration = readFileSync(join(__dirname, 'migration.sql'), 'utf8')) {
    recoverContextReclamation(path);
    this.database = openDatabase(path);
    try {
      this.database.pragma('foreign_keys = ON');
      this.database.pragma('journal_mode = WAL');
      this.database.pragma('synchronous = FULL');
      this.database.pragma('busy_timeout = 5000');
      vector.load(this.database);
      this.runtime = {
        node: process.versions.node,
        sqlite: '',
        vector: '', foreignKeys: this.database.pragma('foreign_keys', { simple: true }) === 1,
        journal: String(this.database.pragma('journal_mode', { simple: true })),
      };
      this.runtime.sqlite = (this.database.prepare('SELECT sqlite_version() AS value').get() as { value: string }).value;
      this.runtime.vector = (this.database.prepare('SELECT vec_version() AS value').get() as { value: string }).value;
      if (this.runtime.sqlite !== '3.53.4' || this.runtime.vector !== 'v0.1.9' || !this.runtime.foreignKeys) {
        throw new Error('The loaded storage engine does not match the verified runtime.');
      }
      const version = Number(this.database.pragma('user_version', { simple: true }));
      if (version > currentStorageSchema) throw new Error('This database requires a newer Ada version.');
      if (version === 0) this.database.transaction(() => {
        this.database.exec(migration);
        this.database.prepare('INSERT INTO schema_version VALUES (1,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 1');
      })();
      if (version < 2) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-2.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (2,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 2');
      })();
      if (version < 3) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-3.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (3,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 3');
      })();
      this.work = new WorkStore(this.database, (taskId, activationId) => this.context.assert(taskId, activationId), task => {
        const result = (task.continuation as { result?: { recall?: import('../../../packages/protocol/src/retrieval.ts').RecallUse } } | null)?.result;
        if (result) this.recall?.answer({ taskId: task.id }, result.recall);
        this.experience.capture(task);
      });
      if (version < 4) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-4.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (4,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 4');
      })();
      if (version < 5) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-5.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (5,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 5');
      })();
      this.knowledge = new KnowledgeStore(this.database);
      if (version < 6) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-6.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (6,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 6');
      })();
      this.search = new KnowledgeSearch(this.database, this.knowledge);
      if (version < 7) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-7.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (7,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 7');
      })();
      this.context = new KnowledgeContext(this.database, this.knowledge, this.search, this.work);
      if (version < 8) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-8.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (8,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 8');
      })();
      if (version < 9) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-9.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (9,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 9');
      })();
      this.importing = new KnowledgeImportStore(this.database, this.knowledge, this.work, this.search);
      if (version < 10) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-10.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (10,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 10');
      })();
      if (version < 11) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-11.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (11,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 11');
      })();
      if (version < 12) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-12.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (12,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 12');
      })();
      this.database.pragma('secure_delete = ON');
      if (version < 13) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-13.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (13,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 13');
      })();
      this.experience = new KnowledgeExperience(this.database, this.knowledge);
      this.reviews = new MemoryReviewJobs(this.database, this.knowledge, this.work);
      if (version < 14) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-14.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (14,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 14');
      })();
      this.toolkit = new ToolkitStore(this.database, this.knowledge, this.work);
      if (version < 15) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-15.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (15,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 15');
      })();
      this.transfer = new KnowledgeTransfer(this.database, this.knowledge);
      if (version < 16) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-16.sql'), 'utf8'));
        this.database.prepare('INSERT INTO schema_version VALUES (16,?)').run(new Date().toISOString());
        this.database.pragma('user_version = 16');
      })();
      if (version < 17) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-17.sql'), 'utf8'));
        this.database.pragma('user_version = 17');
        this.database.prepare('INSERT INTO schema_version VALUES (17,?)').run(new Date().toISOString());
      })();
      if (version < 18) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-18.sql'), 'utf8'));
        this.database.pragma('user_version = 18');
        this.database.prepare('INSERT INTO schema_version VALUES (18,?)').run(new Date().toISOString());
      })();
      this.schedules = new ScheduleStore(this.database, this.work);
      if (version < 19) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-19.sql'), 'utf8'));
        this.database.pragma('user_version = 19');
        this.database.prepare('INSERT INTO schema_version VALUES (19,?)').run(new Date().toISOString());
      })();
      if (version < 20) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-20.sql'), 'utf8'));
        this.database.pragma('user_version = 20');
        this.database.prepare('INSERT INTO schema_version VALUES (20,?)').run(new Date().toISOString());
      })();
      if (version < 21) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-21.sql'), 'utf8'));
        this.database.pragma('user_version = 21');
        this.database.prepare('INSERT INTO schema_version VALUES (21,?)').run(new Date().toISOString());
      })();
      if (version < 22) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-22.sql'), 'utf8'));
        this.database.pragma('user_version = 22');
        this.database.prepare('INSERT INTO schema_version VALUES (22,?)').run(new Date().toISOString());
      })();
      if (version < 23) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-23.sql'), 'utf8'));
        this.database.pragma('user_version = 23');
        this.database.prepare('INSERT INTO schema_version VALUES (23,?)').run(new Date().toISOString());
      })();
      if (version < 24) this.database.transaction(() => {
        this.database.exec(readFileSync(join(__dirname, 'migration-24.sql'), 'utf8'));
        this.database.pragma('user_version = 24');
        this.database.prepare('INSERT INTO schema_version VALUES (24,?)').run(new Date().toISOString());
      })();
      this.recall = new RecallStore(this.database, this.knowledge, this.search);
      this.insights = new MemoryInsights(this.database, this.knowledge, this.context, this.work);
      this.accounting = new AccountingStore(this.database);
      this.indexing = new KnowledgeIndex(this.database, this.search);
      this.interpretation = new InterpretationStore(this.database, this.work, this.knowledge, this.schedules, this.recall);
      this.database.prepare('INSERT OR IGNORE INTO conversation VALUES (?,?)').run('main', new Date().toISOString());
      finishContextReclamation(this.database, path);
    } catch (error) { this.database.close(); throw error; }
  }

  maintainContextStorage() {
    const page = convertContextPage(this.database);
    if (!page.progressed) {
      const garbage = collectContextGarbage(this.database, 8);
      return { ...page, progressed: garbage.documents > 0 || garbage.blocks > 0 };
    }
    return page;
  }

  accept(raw: InputCommand): InputAcceptedEvent {
    const command = parseInput(raw);
    const fingerprint = hash(JSON.stringify(command));
    return this.database.transaction((): InputAcceptedEvent => {
      const previous = this.database.prepare('SELECT fingerprint FROM input_command WHERE command_id=?').get(command.commandId) as { fingerprint: string } | undefined;
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new CommandError('conflict', 'That command identity already belongs to different input.');
        return this.acceptedEvent('c.command_id=?', command.commandId);
      }
      const now = new Date().toISOString();
      const source = this.knowledge.ownerSource(command);
      this.database.prepare("INSERT INTO input_command(command_id,conversation_id,source_revision_id,fingerprint,received_at,handling,interpretation_revision_id) VALUES (?,?,?,?,?,'pending',NULL)").run(command.commandId, command.conversationId, source.revisionId, fingerprint, now);
      const event = this.database.prepare("INSERT INTO client_event(event_id,conversation_id,command_id,kind,committed_at) VALUES(?,?,?,'input.accepted',?)").run(randomUUID(), command.conversationId, command.commandId, now);
      this.interpretation.enqueue(command.commandId, command.targetTaskId ?? null);
      return { commandId: command.commandId, sequence: Number(event.lastInsertRowid), receivedAt: now, handling: 'pending', kind: 'input.accepted', content: command.content, ...(command.attachments ? { attachments: command.attachments } : {}) };
    })();
  }

  snapshot(page?: import('../../../packages/protocol/src/index.ts').ConversationPageRequest): Snapshot {
    if (page !== undefined && (!page || typeof page !== 'object' || !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100 || page.before !== undefined && (!Number.isSafeInteger(page.before) || page.before < 1) ||
      page.query !== undefined && (typeof page.query !== 'string' || page.query.length > 500) ||
      page.preserveActive !== undefined && typeof page.preserveActive !== 'boolean' ||
      [page.excluded, page.included].some(ids => ids !== undefined && (!Array.isArray(ids) || ids.length > 50_000 || ids.some(id => typeof id !== 'string' || id.length > 64))))) throw new CommandError('invalid_input', 'Invalid conversation page.');
    return this.database.transaction((): Snapshot => {
      if (page) {
        let excluded = page.excluded ?? [];
        if (page.preserveActive && excluded.length) {
          const tasks = this.database.prepare('SELECT task_id AS id,parent_task_id AS parentId,source_command_id AS sourceCommandId,status,purpose FROM task').all() as Task[];
          const handling = (this.database.prepare('SELECT value FROM input_handling WHERE command_id IN (SELECT value FROM json_each(?))')
            .all(JSON.stringify(excluded)) as { value: string }[]).map(row => publicHandling(JSON.parse(row.value)));
          const policy = dismissalPolicy({ version: 1, sequence: 0, messages: [], tasks, handling }, { outbox: [], draft: '' });
          excluded = excluded.filter(id => policy.input(id));
        }
        const rows = this.database.prepare(`${eventQuery} WHERE e.kind='input.accepted' AND p.deleted_at IS NULL AND e.sequence<?
          AND c.command_id NOT IN (SELECT value FROM json_each(?))
          AND (? IS NULL OR c.command_id IN (SELECT value FROM json_each(?)))
          AND (? = '' OR instr(lower(p.inline_text), lower(?)) > 0 OR EXISTS
            (SELECT 1 FROM input_handling h, json_each(h.value, '$.consequences') answer WHERE h.command_id=c.command_id
             AND instr(lower(coalesce(json_extract(answer.value,'$.text'),json_extract(answer.value,'$.question'),'')),lower(?)) > 0))
          ORDER BY e.sequence DESC LIMIT ?`)
          .all(page.before ?? Number.MAX_SAFE_INTEGER, JSON.stringify(excluded), page.included === undefined ? null : 1,
            JSON.stringify(page.included ?? []), page.query?.trim() ?? '', page.query?.trim() ?? '', page.query?.trim() ?? '', page.limit + 1) as InputAcceptedEvent[];
        const more = rows.length > page.limit, messages = rows.slice(0, page.limit).reverse().map(decodeInput);
        const handling = (this.database.prepare('SELECT value FROM input_handling WHERE command_id IN (SELECT value FROM json_each(?)) ORDER BY rowid')
          .all(JSON.stringify(messages.map(message => message.commandId))) as { value: string }[]).map(row => publicHandling(JSON.parse(row.value)));
        const sequence = (this.database.prepare('SELECT coalesce(max(sequence),0) AS n FROM client_event').get() as { n: number }).n;
        return { version: 1, sequence, messages, handling, ...(page.before === undefined ? { tasks: this.desktopTasks().tasks } : {}), history: { olderCursor: more ? messages[0]!.sequence : null, pageSize: page.limit } };
      }
      const messages = this.database.prepare(`${eventQuery} WHERE e.kind='input.accepted' AND p.deleted_at IS NULL ORDER BY e.sequence`).all() as InputAcceptedEvent[];
      const deletedInputs = (this.database.prepare(`${eventQuery} WHERE e.kind='input.accepted' AND p.deleted_at IS NOT NULL`).all() as InputAcceptedEvent[]).map(row => row.commandId);
      const sequence = (this.database.prepare('SELECT coalesce(max(sequence),0) AS n FROM client_event').get() as { n: number }).n;
      return { version: 1, sequence, messages: messages.map(decodeInput), tasks: this.desktopTasks().tasks, handling: this.interpretation.snapshot().map(publicHandling), ...(deletedInputs.length ? { deletedInputs } : {}) };
    })();
  }
  events(after: number): ConversationEvent[] {
    const rows = this.database.prepare(`SELECT e.sequence,e.kind,e.command_id AS commandId,coalesce(t.value,e.value) AS value FROM client_event e
      LEFT JOIN task_transition t ON t.sequence=e.task_event_sequence WHERE e.sequence>? ORDER BY e.sequence LIMIT 100`).all(after) as { sequence: number; kind: string; commandId: string | null; value: string | null }[];
    const taskEvent = (value: string) => {
      const task = JSON.parse(value);
      return presentTask({ ...task, ...taskClock(this.database, task.id, task.revision) });
    };
    return rows.map(row => row.kind === 'task.changed' ? { kind: 'task.changed', sequence: row.sequence, task: taskEvent(row.value!) } :
      row.kind === 'input.handled' ? { kind: 'input.handled', sequence: row.sequence, handling: publicHandling(JSON.parse(row.value!)) } :
      this.acceptedEvent('e.sequence=?', row.sequence));
  }
  private acceptedEvent(predicate: 'e.sequence=?' | 'c.command_id=?', value: string | number): InputAcceptedEvent {
    const row = this.database.prepare(`${eventQuery} WHERE ${predicate} AND e.kind='input.accepted'`).get(value) as InputAcceptedEvent;
    if (row.content !== null) return decodeInput(row);
    const { attachments: _attachments, ...event } = decodeInput(row);
    return { ...event, content: '', deleted: true };
  }
  acknowledgeEvents(sequence: number) {
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new CommandError('invalid_input', 'Invalid event cursor.');
    this.database.prepare(`UPDATE pending_delivery SET acknowledged=1 WHERE acknowledged=0 AND destination='desktop' AND event_sequence IN (
      SELECT task_event_sequence FROM client_event WHERE sequence<=? AND task_event_sequence IS NOT NULL)`).run(sequence);
  }
  modelConfiguration(): ModelConfiguration | undefined {
    const row = this.database.prepare('SELECT value FROM model_configuration WHERE singleton=1').get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as ModelConfiguration : undefined;
  }
  saveModelConfiguration(configuration: ModelConfiguration) {
    this.database.transaction(() => {
      const embedding = configuration.embedding;
      if (embedding) {
        const prior = this.database.prepare('SELECT model,dimensions FROM embedding_generation WHERE generation=?').get(embedding.generation) as { model: string; dimensions: number } | undefined;
        if (prior && (prior.model !== embedding.model || prior.dimensions !== embedding.dimensions)) throw new CommandError('conflict', 'An embedding generation cannot change its model or dimensions.');
        this.database.prepare('INSERT OR IGNORE INTO embedding_generation VALUES(?,?,?)').run(embedding.generation, embedding.model, embedding.dimensions);
      }
      this.database.prepare('INSERT INTO model_configuration VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET value=excluded.value').run(JSON.stringify(configuration));
    })();
  }
  costs(dayStart: string) { return summarizeCosts(this.database, dayStart); }
  modelAttempt(id: string): ModelAttempt | undefined {
    const row = this.database.prepare('SELECT value FROM model_attempt WHERE attempt_id=?').get(id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as ModelAttempt : undefined;
  }
  beginModelAttempt(attempt: ModelAttempt, fingerprint: string): { attempt: ModelAttempt; created: boolean } {
    attempt = nativeAccountingOnly(attempt);
    if (this.database.prepare('SELECT 1 FROM erased_model_attempt WHERE attempt_id=?').get(attempt.id)) throw new CommandError('conflict', 'This attempt used deleted context.');
    const prior = this.database.prepare('SELECT fingerprint,value FROM model_attempt WHERE attempt_id=?').get(attempt.id) as { fingerprint: string; value: string } | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new CommandError('conflict', 'That attempt identity already has different input.');
      return { attempt: JSON.parse(prior.value) as ModelAttempt, created: false };
    }
    this.database.prepare('INSERT INTO model_attempt VALUES(?,?,?)').run(attempt.id, fingerprint, JSON.stringify(attempt));
    return { attempt, created: true };
  }
  saveModelAttempt(attempt: ModelAttempt) {
    attempt = nativeAccountingOnly(attempt);
    if (this.database.prepare('SELECT 1 FROM erased_model_attempt WHERE attempt_id=?').get(attempt.id)) {
      attempt = { ...attempt, text: '', error: 'Content deleted.' };
      delete attempt.tools; delete attempt.continuation; delete attempt.failure; delete attempt.thinking;
    }
    if (this.database.prepare('UPDATE model_attempt SET value=? WHERE attempt_id=?').run(JSON.stringify(attempt), attempt.id).changes !== 1) throw new Error('Unknown attempt.');
  }
  unreviewedModelCharge(model: string): ModelAttempt | undefined {
    const row = this.database.prepare("SELECT value FROM model_attempt WHERE json_extract(value,'$.model')=? AND json_extract(value,'$.usage.cost')>0 AND json_extract(value,'$.billingReviewedAt') IS NULL ORDER BY rowid DESC LIMIT 1").get(model) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as ModelAttempt : undefined;
  }
  reviewModelCharge(id: string) {
    if (this.database.prepare("UPDATE model_attempt SET value=json_set(value,'$.billingReviewedAt',?) WHERE attempt_id=? AND json_extract(value,'$.endedAt') IS NOT NULL AND json_extract(value,'$.usage.cost')>0").run(new Date().toISOString(), id).changes !== 1) throw new Error('The charged attempt is not ready for review.');
  }
  recoverModelAttempts() {
    this.database.prepare(`UPDATE model_attempt SET value=json_set(value,'$.status','interrupted','$.error','The server restarted during this attempt. Output and known usage are retained.','$.failure',json('{"code":"server_restarted","retryable":true}'),'$.endedAt',?)
        WHERE json_extract(value,'$.status')='running'`).run(new Date().toISOString());
    this.database.prepare(`UPDATE model_attempt SET value=json_set(value,'$.endedAt',?)
      WHERE json_extract(value,'$.status')<>'running' AND json_extract(value,'$.endedAt') IS NULL`).run(new Date().toISOString());
    this.database.prepare(`UPDATE model_attempt SET value=json_set(value,'$.accountingPending',json('true'))
      WHERE json_extract(value,'$.providerId') IS NOT NULL AND json_extract(value,'$.usage.cost') IS NULL
      AND json_extract(value,'$.model') NOT LIKE 'codex/%' AND json_extract(value,'$.model') NOT LIKE 'opencode/%'
      AND json_extract(value,'$.model')<>'muse-spark-1.3-contributor-free'
      AND coalesce(json_extract(value,'$.accounting.conflict'),0)=0`).run();
  }
  async backup(destination: string) { compactDatabaseCopy(this.database, destination); }
  deletionPlan(roots: string[]) { return new KnowledgeDeletion(this.database).plan(roots); }
  restorePreview(path: string) { return new CheckpointRestoration(this.database, this.knowledge).preview(path); }
  restoreReceipt(id: string) { return new CheckpointRestoration(this.database, this.knowledge).receipt(id); }
  restoreCheckpoint(id: string, checkpointId: string, path: string) { return new CheckpointRestoration(this.database, this.knowledge).restore(id, checkpointId, path); }
  deletionReceipt(id: string) { return new KnowledgeDeletion(this.database).receipt(id); }
  eraseKnowledge(id: string, roots: string[], fingerprint: string) {
    return this.database.transaction(() => {
      const plan = new KnowledgeDeletion(this.database).erase(id, roots, fingerprint, this.work);
      this.schedules.eraseSources(plan.records.map(record => record.recordId), plan.scheduleIds);
      return plan;
    })();
  }
  desktopTasks() { return desktopTaskSnapshot(this.database); }
  eventSequence() { return (this.database.prepare('SELECT coalesce(max(sequence),0) AS n FROM client_event').get() as { n: number }).n; }
  pendingDeletionFiles() { return new KnowledgeDeletion(this.database).pendingFiles(); }
  finishDeletionFiles(id: string, error: string | null) { return new KnowledgeDeletion(this.database).finishFiles(id, error); }
  close() { closeWithContextReclamation(this.database, this.path); }
}
