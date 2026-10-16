import { currentStorageSchema, minimumCheckpointStorageSchema } from '../../../packages/protocol/src/storage-schema.ts';
import type Database from 'better-sqlite3';
import { openDatabase } from './security/database.ts';
import { CommandError } from '../../../packages/protocol/src/index.ts';
import type { RestoreResult } from '../../../packages/protocol/src/recovery.ts';
import { KnowledgeStore } from './knowledge/store.ts';

type RecordHead = { id: string; revision: string; kind: string; deleted: string | null };
const heads = 'SELECT record_id AS id,current_revision_id AS revision,kind,deleted_at AS deleted FROM knowledge_record';
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Restores previous understanding while retaining later evidence and the entire effect journal. */
export class CheckpointRestoration {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore) {}
  receipt(id: string): RestoreResult | undefined {
    const row = this.db.prepare('SELECT result FROM checkpoint_restore WHERE restore_id=?').get(id) as { result: string } | undefined;
    return row ? JSON.parse(row.result) as RestoreResult : undefined;
  }
  private inspect(path: string) {
    const checkpoint = openDatabase(path, { readonly: true, fileMustExist: true });
    try {
      const version = Number(checkpoint.pragma('user_version', { simple: true }));
      if (version < minimumCheckpointStorageSchema || version > currentStorageSchema) throw new CommandError('conflict', 'This checkpoint needs a compatible runtime.');
      const changes = checkpoint.prepare('SELECT sequence,change_id AS id FROM memory_change ORDER BY sequence').all() as { sequence: number; id: string }[];
      const current = this.db.prepare('SELECT change_id AS id FROM memory_change WHERE sequence=?');
      for (const change of changes) if ((current.get(change.sequence) as { id: string } | undefined)?.id !== change.id) throw new CommandError('conflict', 'This checkpoint belongs to a different memory history.');
      const inputs = checkpoint.prepare('SELECT command_id AS id,fingerprint FROM input_command').all() as { id: string; fingerprint: string }[];
      const input = this.db.prepare('SELECT fingerprint FROM input_command WHERE command_id=?');
      for (const row of inputs) if ((input.get(row.id) as { fingerprint: string } | undefined)?.fingerprint !== row.fingerprint) throw new CommandError('conflict', 'This checkpoint belongs to a different conversation.');
      const through = changes.at(-1)?.sequence ?? 0;
      const protectedRows = this.db.prepare(`WITH RECURSIVE protected(id) AS (
        SELECT r.revision_id FROM knowledge_revision r JOIN knowledge_record k USING(record_id)
          WHERE k.kind='source' AND r.change_sequence>?
        UNION SELECT l.owner_revision_id FROM knowledge_link l JOIN protected p ON l.target_revision_id=p.id
        UNION SELECT l.owner_revision_id FROM knowledge_link l JOIN knowledge_record k ON l.target_record_id=k.record_id
          JOIN protected p ON p.id=k.current_revision_id WHERE l.target_revision_id IS NULL
      ) SELECT DISTINCT r.record_id AS id FROM protected p JOIN knowledge_revision r ON r.revision_id=p.id`).all(through) as { id: string }[];
      const protectedIds = new Set(protectedRows.map(row => row.id));
      const erased = new Set(this.knowledge.erasedRecords());
      const existing = this.db.prepare(heads).all() as RecordHead[];
      const previous = new Map((checkpoint.prepare(heads).all() as RecordHead[]).map(row => [row.id, row]));
      const saved = new KnowledgeStore(checkpoint);
      const revisions = [], withdrawn: string[] = [];
      let protectedRecords = 0;
      for (const row of existing) {
        if (row.kind === 'source') continue;
        if (protectedIds.has(row.id) || erased.has(row.id)) { protectedRecords++; continue; }
        const before = previous.get(row.id);
        if (!before || before.deleted) { if (!row.deleted) withdrawn.push(row.id); continue; }
        if (row.revision === before.revision && !row.deleted) continue;
        const revision = saved.inspect(row.id);
        if (!revision) continue;
        // A record whose old evidence was subsequently erased stays inaccessible.
        const inaccessible = this.db.prepare(`WITH RECURSIVE evidence(id) AS (
          SELECT target_record_id FROM knowledge_link WHERE owner_revision_id=?
          UNION SELECT l.target_record_id FROM knowledge_link l JOIN knowledge_revision r ON l.owner_revision_id=r.revision_id
            JOIN evidence e ON e.id=r.record_id
        ) SELECT 1 FROM evidence JOIN knowledge_erasure ON record_id=id LIMIT 1`).get(before.revision);
        if (inaccessible) { protectedRecords++; continue; }
        revisions.push(revision);
      }
      const originalIds = new Set(inputs.map(row => row.id));
      const newerInputs = (this.db.prepare('SELECT command_id AS id FROM input_command').all() as { id: string }[]).filter(row => !originalIds.has(row.id)).length;
      const retainedTasks = (this.db.prepare('SELECT count(*) AS n FROM task').get() as { n: number }).n;
      return { revisions, withdrawn, protectedRecords, newerInputs, retainedTasks };
    } finally { checkpoint.close(); }
  }
  preview(path: string) {
    const plan = this.inspect(path);
    return { restored: plan.revisions.length, withdrawn: plan.withdrawn.length, protectedRecords: plan.protectedRecords, newerInputs: plan.newerInputs, retainedTasks: plan.retainedTasks,
      assets: plan.revisions.flatMap(record => record.content.kind === 'asset' ? [{ hash: record.content.hash, bytes: record.content.bytes }] : []) };
  }
  restore(id: string, checkpointId: string, path: string): RestoreResult {
    if (!uuid.test(id) || !uuid.test(checkpointId)) throw new CommandError('invalid_input', 'Invalid restore identity.');
    return this.db.transaction(() => {
      const prior = this.receipt(id);
      if (prior) {
        if (prior.checkpointId !== checkpointId) throw new CommandError('conflict', 'That restore identity refers to another checkpoint.');
        return prior;
      }
      if (this.db.prepare('SELECT 1 FROM task WHERE worker_generation IS NOT NULL LIMIT 1').get() ||
        this.db.prepare("SELECT 1 FROM model_attempt WHERE json_extract(value,'$.status')='running' LIMIT 1").get()) throw new CommandError('conflict', 'Stop active workers before restoring memory.');
      const plan = this.inspect(path);
      this.knowledge.restore(id, plan.revisions, plan.withdrawn);
      const result: RestoreResult = { id, checkpointId, restored: plan.revisions.length, withdrawn: plan.withdrawn.length,
        protectedRecords: plan.protectedRecords, newerInputs: plan.newerInputs, retainedTasks: plan.retainedTasks };
      this.db.prepare('INSERT INTO checkpoint_restore VALUES(?,?,?,?)').run(id, checkpointId, JSON.stringify(result), new Date().toISOString());
      if ((this.db.pragma('foreign_key_check') as unknown[]).length) throw new Error('Restored references failed verification.');
      return result;
    })();
  }
}
