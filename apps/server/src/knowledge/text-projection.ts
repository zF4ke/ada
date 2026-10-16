import type Database from 'better-sqlite3';
import { setImmediate } from 'node:timers/promises';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { SqlStatements } from '../statements.ts';

export type TextProjectionPage = { processed: number; bytes: number; coverage: number; complete: boolean };
export type TextProjectionBudget = { records?: number; bytes?: number };
type Sweep = { through: number; sequence: number; recordId: string };

/** The complete coverage and the unfinished sweep cursor have different meanings. */
export class TextProjection {
  private readonly statements: SqlStatements;
  constructor(private readonly db: Database.Database, private readonly project: (recordId: string) => void) { this.statements = new SqlStatements(db); }
  pending() {
    return Boolean(this.statements.prepare(`SELECT 1 FROM memory_change WHERE sequence>
      (SELECT coverage_sequence FROM knowledge_search_state WHERE singleton=1) LIMIT 1`).get());
  }
  page(budget: TextProjectionBudget = {}): TextProjectionPage {
    const records = budget.records ?? 128, bytes = budget.bytes ?? 512 * 1024;
    if (!Number.isSafeInteger(records) || records < 1 || records > 1024 || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 16 * 1024 * 1024) {
      throw new CommandError('invalid_input', 'Invalid text projection page budget.');
    }
    return this.db.transaction(() => {
      let coverage = (this.statements.prepare('SELECT coverage_sequence AS n FROM knowledge_search_state WHERE singleton=1').get() as { n: number }).n;
      let sweep = this.statements.prepare('SELECT through_sequence AS through,cursor_sequence AS sequence,cursor_record AS recordId FROM knowledge_text_sweep WHERE singleton=1').get() as Sweep | undefined;
      if (!sweep) {
        const through = (this.statements.prepare('SELECT coalesce(max(sequence),0) AS n FROM memory_change').get() as { n: number }).n;
        if (through <= coverage) return { processed: 0, bytes: 0, coverage, complete: true };
        sweep = { through, sequence: coverage + 1, recordId: '' };
        this.statements.prepare('INSERT INTO knowledge_text_sweep VALUES(1,?,?,?)').run(through, sweep.sequence, '');
      }
      // The tuple remains valid when a snapshot gives thousands of records one sequence.
      const changed = this.statements.prepare(`SELECT c.change_sequence AS sequence,c.record_id AS recordId,coalesce(p.byte_length,0) AS bytes
        FROM knowledge_change_record c LEFT JOIN knowledge_record k ON k.record_id=c.record_id
        LEFT JOIN knowledge_revision r ON r.revision_id=k.current_revision_id LEFT JOIN payload p ON p.payload_id=r.content_payload_id
        WHERE (c.change_sequence,c.record_id)>(?,?) AND c.change_sequence<=? ORDER BY c.change_sequence,c.record_id LIMIT ?`)
        .all(sweep.sequence, sweep.recordId, sweep.through, records) as { sequence: number; recordId: string; bytes: number }[];
      let processed = 0, consumed = 0;
      const started = performance.now();
      for (const row of changed) {
        // One canonical record is atomic. An oversized record gets its own page.
        if (processed && (consumed + row.bytes > bytes || performance.now() - started >= 8)) break;
        this.project(row.recordId); processed++; consumed += row.bytes;
        sweep.sequence = row.sequence; sweep.recordId = row.recordId;
      }
      this.statements.prepare('UPDATE knowledge_text_sweep SET cursor_sequence=?,cursor_record=? WHERE singleton=1').run(sweep.sequence, sweep.recordId);
      const remaining = this.statements.prepare(`SELECT 1 FROM knowledge_change_record WHERE
        (change_sequence,record_id)>(?,?) AND change_sequence<=? LIMIT 1`).get(sweep.sequence, sweep.recordId, sweep.through);
      if (!remaining) {
        coverage = sweep.through;
        this.statements.prepare('UPDATE knowledge_search_state SET coverage_sequence=? WHERE singleton=1').run(coverage);
        this.statements.prepare('DELETE FROM knowledge_text_sweep WHERE singleton=1').run();
      }
      return { processed, bytes: consumed, coverage, complete: !this.pending() };
    })();
  }
}

/** One yielding catch-up pump serves all consumers. Rejections release every waiter. */
export class TextProjectionPump {
  private running?: Promise<void>;
  constructor(private readonly projection: { pending(): boolean; page(): unknown }) {}
  async ready() {
    while (this.projection.pending()) {
      this.running ??= this.drain().finally(() => { this.running = undefined; });
      await this.running;
    }
  }
  private async drain() {
    do {
      await setImmediate();
      this.projection.page();
    } while (this.projection.pending());
  }
}
