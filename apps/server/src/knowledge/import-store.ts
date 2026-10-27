import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';
import type { SourceContent } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeStore } from './store.ts';
import type { WorkStore } from '../work/store.ts';
import type { KnowledgeSearch } from './search.ts';

export type ImportRequest = { path: string; namespace: string; format: 'text' | 'jsonl' };
export type ImportProgress = ImportRequest & { id: string; taskId: string; hash: string; bytes: number; offset: number; ordinal: number; complete: boolean };
export type ImportItem = { start: number; end: number; source: SourceContent };
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const conflict = (message: string): never => { throw new CommandError('conflict', message); };

/** Source capture, text projection and the resume cursor share a transaction. */
export class KnowledgeImportStore {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore, private readonly work: WorkStore,
    private readonly search: Pick<KnowledgeSearch, 'synchronize'>) {}
  list(after = 0): import('../../../../packages/protocol/src/imports.ts').SourceImports {
    if (!Number.isSafeInteger(after) || after < 0) invalid('Invalid import cursor.');
    const rows = this.db.prepare(`SELECT rowid AS cursor,import_id AS id,task_id AS taskId,source_path AS path,namespace,
      total_bytes AS bytes,next_offset AS offset,next_ordinal AS sources,complete
      FROM source_import WHERE rowid>? AND source_path<>'' ORDER BY rowid LIMIT 21`).all(after) as
      (Omit<import('../../../../packages/protocol/src/imports.ts').SourceImport, 'complete'> & { cursor: number; complete: number })[];
    return { imports: rows.slice(0, 20).map(({ cursor, complete, ...item }) => ({ ...item, complete: Boolean(complete) })),
      nextCursor: rows.length > 20 ? rows[19]!.cursor : null };
  }
  get(id: string): ImportProgress | undefined {
    const row = this.db.prepare(`SELECT import_id AS id,task_id AS taskId,namespace,source_path AS path,format,
      asset_hash AS hash,total_bytes AS bytes,next_offset AS offset,next_ordinal AS ordinal,complete FROM source_import WHERE import_id=?`).get(id) as (Omit<ImportProgress, 'complete'> & { complete: number }) | undefined;
    return row ? { ...row, complete: Boolean(row.complete) } : undefined;
  }
  reconcileRawDeliveries() {
    // Older runtimes broadcast every new row in a task-owned import. Release only
    // those raw first revisions, preserving corrections and all other controls.
    return this.db.prepare(`DELETE FROM knowledge_delivery WHERE state='pending'
      AND change_sequence IN (
        SELECT c.sequence FROM memory_change c JOIN source_import j ON j.import_id=c.cause_id
        WHERE EXISTS(SELECT 1 FROM knowledge_change_record k WHERE k.change_sequence=c.sequence)
        AND NOT EXISTS (
          SELECT 1 FROM knowledge_change_record k JOIN knowledge_revision r USING(revision_id)
          WHERE k.change_sequence=c.sequence AND (r.base_revision_id IS NOT NULL OR r.origin_kind IS NOT 'import'
            OR NOT EXISTS(SELECT 1 FROM source_import_item i WHERE i.import_id=j.import_id AND i.revision_id=r.revision_id))
        )
      )`).run().changes;
  }
  begin(claim: TaskClaim, attemptId: string, asset: { hash: string; bytes: number }) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || attempt.adapter !== 'import_sources') return conflict('Unknown source import operation.');
      this.work.markSent(claim, attemptId);
      const request = attempt.request as ImportRequest;
      if (!request.path || !request.namespace || request.namespace.length > 256 || !['text', 'jsonl'].includes(request.format)) invalid('Invalid source import.');
      const stored = this.db.prepare('SELECT bytes FROM managed_asset WHERE hash=?').get(asset.hash) as { bytes: number } | undefined;
      if (!stored || stored.bytes !== asset.bytes) invalid('Import bytes have not been verified.');
      const existing = this.db.prepare(`SELECT import_id AS id FROM source_import WHERE task_id=? AND namespace=? AND source_path=? AND format=? AND asset_hash=?`)
        .get(claim.taskId, request.namespace, request.path, request.format, asset.hash) as { id: string } | undefined;
      const id = existing?.id ?? randomUUID();
      if (!existing) this.db.prepare(`INSERT INTO source_import(import_id,task_id,namespace,source_path,format,asset_hash,total_bytes,created_at) VALUES(?,?,?,?,?,?,?,?)`)
        .run(id, claim.taskId, request.namespace, request.path, request.format, asset.hash, asset.bytes, new Date().toISOString());
      const prior = this.db.prepare('SELECT import_id AS id FROM source_import_attempt WHERE attempt_id=?').get(attemptId) as { id: string } | undefined;
      if (prior && prior.id !== id) conflict('Import attempt changed its source bytes.');
      this.db.prepare(`INSERT OR IGNORE INTO source_import_attempt SELECT ?,?,coalesce(max(sequence),0) FROM memory_change`).run(attemptId, id);
      return this.get(id)!;
    })();
  }
  page(claim: TaskClaim, attemptId: string, expected: { offset: number; ordinal: number }, items: ImportItem[], end: number, complete: boolean) {
    return this.db.transaction(() => {
      const task = this.work.task(claim.taskId), attempt = this.work.attempt(attemptId);
      if (!task || task.intent !== 'run' || task.status !== 'running' || task.revision !== claim.revision || task.generation !== claim.generation ||
        !attempt || attempt.taskId !== task.id || attempt.generation !== claim.generation || attempt.taskRevision !== claim.revision || attempt.outcome !== 'pending' || !attempt.sentAt) conflict('The import no longer owns this task.');
      const ownership = this.db.prepare('SELECT import_id AS id,start_sequence AS sequence FROM source_import_attempt WHERE attempt_id=?').get(attemptId) as { id: string; sequence: number } | undefined;
      if (!ownership) return conflict('The import has not begun.');
      const job = this.get(ownership.id)!;
      if (job.offset !== expected.offset || job.ordinal !== expected.ordinal || job.complete) conflict('Import progress changed.');
      // The import's own retained sources do not interrupt the same admitted operation. Other changes do.
      if (this.db.prepare(`SELECT 1 FROM knowledge_delivery d JOIN memory_change c ON c.sequence=d.change_sequence
        WHERE d.task_id=? AND d.state='pending' AND c.sequence>? AND c.cause_id<>? LIMIT 1`).get(claim.taskId, ownership.sequence, job.id)) throw new CommandError('context_stale', 'Knowledge changed during import. Review it before resuming.');
      if (!Array.isArray(items) || items.length > 64 || !Number.isSafeInteger(end) || end <= job.offset || end > job.bytes || typeof complete !== 'boolean' || complete !== (end === job.bytes)) invalid('Invalid import page boundary.');
      let cursor = job.offset;
      for (const [index, item] of items.entries()) {
        if (!Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.start < cursor || item.end <= item.start || item.end > end ||
          item.source.origin !== 'import' || item.source.external?.namespace !== job.namespace) invalid('Invalid imported source provenance.');
        const identity = this.db.prepare('SELECT record_id AS id FROM source_identity WHERE namespace=? AND external_id=?').get(job.namespace, item.source.external!.id) as { id: string } | undefined;
        const previous = identity ? this.knowledge.inspect(identity.id) : undefined;
        const source = this.knowledge.capture({ id: randomUUID(), causeId: job.id, source: item.source, ...(previous ? { baseRevisionId: previous.revisionId } : {}) }, { passiveNewImport: true });
        this.db.prepare('INSERT INTO source_import_item VALUES(?,?,?,?,?,?,?)').run(job.id, job.ordinal + index, item.start, item.end, item.source.external!.id, source.recordId, source.revisionId);
        cursor = item.end;
      }
      this.db.prepare('UPDATE source_import SET next_offset=?,next_ordinal=?,complete=? WHERE import_id=?').run(end, job.ordinal + items.length, Number(complete), job.id);
      // Keep lexical search current even when embeddings are disabled. A failed
      // projection rolls back this page, so a resumed import cannot skip its text.
      this.search.synchronize();
      return this.get(job.id)!;
    })();
  }
  recover(attemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.adapter !== 'import_sources' || attempt.outcome !== 'uncertain') return attempt;
      const ref = this.db.prepare('SELECT import_id AS id FROM source_import_attempt WHERE attempt_id=?').get(attemptId) as { id: string } | undefined;
      const progress = ref ? this.get(ref.id) : undefined;
      return this.work.observe({ id: randomUUID(), attemptId, outcome: progress?.complete ? 'succeeded' : 'failed', released: true,
        result: { ...(progress ? { progress } : {}), ...(progress?.complete ? {} : { error: 'Import interrupted. Committed sources remain; repeating the same import resumes its cursor.' }) } });
    })();
  }
}
export type ImportMethod = keyof KnowledgeImportStore;
export type ImportStoreRequest = { [K in ImportMethod]: { method: K; args: Parameters<KnowledgeImportStore[K]> } }[ImportMethod];
export function executeImport(store: KnowledgeImportStore, request: ImportStoreRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
