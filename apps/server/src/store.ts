import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CommandError, parseInput, type ConversationEvent, type InputCommand, type RuntimeInfo, type Snapshot } from '../../../packages/protocol/src/index.ts';
import type { ModelAttempt, ModelConfiguration } from '../../../packages/protocol/src/models.ts';

const hash = (content: string) => createHash('sha256').update(content).digest('hex');
const eventQuery = `SELECT e.sequence, c.command_id AS commandId, c.received_at AS receivedAt,
  c.handling, e.kind, p.inline_text AS content
  FROM client_event e JOIN input_command c USING(command_id)
  JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
  JOIN payload p ON p.payload_id=r.content_payload_id`;

/** Owns short, atomic writes. The server invokes this only on its persistence worker. */
export class ConversationStore {
  private readonly database: Database.Database;
  readonly runtime: RuntimeInfo;

  constructor(path: string, migration = readFileSync(join(__dirname, 'migration.sql'), 'utf8')) {
    this.database = new Database(path);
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
      if (version > 2) throw new Error('This database requires a newer Ada version.');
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
      this.database.prepare('INSERT OR IGNORE INTO conversation VALUES (?,?)').run('main', new Date().toISOString());
    } catch (error) { this.database.close(); throw error; }
  }

  accept(raw: InputCommand): ConversationEvent {
    const command = parseInput(raw);
    const fingerprint = hash(JSON.stringify(command));
    return this.database.transaction((): ConversationEvent => {
      const previous = this.database.prepare('SELECT fingerprint FROM input_command WHERE command_id=?').get(command.commandId) as { fingerprint: string } | undefined;
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new CommandError('conflict', 'That command identity already belongs to different input.');
        return this.database.prepare(`${eventQuery} WHERE c.command_id=?`).get(command.commandId) as ConversationEvent;
      }
      const now = new Date().toISOString();
      const payload = randomUUID(), record = randomUUID(), revision = randomUUID();
      const change = this.database.prepare('INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES(?,?,?)').run(randomUUID(), command.commandId, now).lastInsertRowid;
      this.database.prepare('INSERT INTO payload VALUES (?, ?, ?, NULL, ?, ?, NULL)').run(payload, 'text/plain', command.content, hash(command.content), Buffer.byteLength(command.content));
      this.database.prepare("INSERT INTO knowledge_record VALUES (?,'source',?,NULL)").run(record, revision);
      this.database.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,change_sequence,content_payload_id,origin_kind,status,recorded_at)
        VALUES(?,?,1,?,?,'owner','current',?)`).run(revision, record, change, payload, now);
      this.database.prepare("INSERT INTO input_command VALUES (?,?,?,?,?,'pending',NULL)").run(command.commandId, command.conversationId, revision, fingerprint, now);
      const event = this.database.prepare("INSERT INTO client_event(event_id,conversation_id,command_id,kind,committed_at) VALUES(?,?,?,'input.accepted',?)").run(randomUUID(), command.conversationId, command.commandId, now);
      return { commandId: command.commandId, sequence: Number(event.lastInsertRowid), receivedAt: now, handling: 'pending', kind: 'input.accepted', content: command.content };
    })();
  }

  snapshot(): Snapshot {
    return this.database.transaction((): Snapshot => {
      const messages = this.database.prepare(`${eventQuery} ORDER BY e.sequence`).all() as ConversationEvent[];
      return { version: 1, sequence: messages.at(-1)?.sequence ?? 0, messages };
    })();
  }
  events(after: number): ConversationEvent[] {
    return this.database.prepare(`${eventQuery} WHERE e.sequence>? ORDER BY e.sequence LIMIT 100`).all(after) as ConversationEvent[];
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
  modelAttempt(id: string): ModelAttempt | undefined {
    const row = this.database.prepare('SELECT value FROM model_attempt WHERE attempt_id=?').get(id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as ModelAttempt : undefined;
  }
  beginModelAttempt(attempt: ModelAttempt, fingerprint: string): { attempt: ModelAttempt; created: boolean } {
    const prior = this.database.prepare('SELECT fingerprint,value FROM model_attempt WHERE attempt_id=?').get(attempt.id) as { fingerprint: string; value: string } | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new CommandError('conflict', 'That attempt identity already has different input.');
      return { attempt: JSON.parse(prior.value) as ModelAttempt, created: false };
    }
    this.database.prepare('INSERT INTO model_attempt VALUES(?,?,?)').run(attempt.id, fingerprint, JSON.stringify(attempt));
    return { attempt, created: true };
  }
  saveModelAttempt(attempt: ModelAttempt) {
    if (this.database.prepare('UPDATE model_attempt SET value=? WHERE attempt_id=?').run(JSON.stringify(attempt), attempt.id).changes !== 1) throw new Error('Unknown attempt.');
  }
  recoverModelAttempts() {
    this.database.prepare(`UPDATE model_attempt SET value=json_set(value,'$.status','interrupted','$.error','The server restarted during this attempt. Output and known usage are retained.','$.endedAt',?)
        WHERE json_extract(value,'$.status')='running'`).run(new Date().toISOString());
    this.database.prepare(`UPDATE model_attempt SET value=json_set(value,'$.accountingPending',json('false')) WHERE json_extract(value,'$.accountingPending')=1`).run();
  }
  close() { this.database.close(); }
}
