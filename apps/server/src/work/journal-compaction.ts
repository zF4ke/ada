import type Database from 'better-sqlite3';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import { presentTask } from './task-projection.ts';
import { parseOwnerAnswer } from '../../../../packages/protocol/src/questions.ts';
import { randomUUID } from 'node:crypto';
import { copyDatabase } from '../security/database.ts';

export type JournalCompaction = { after: number; scanned: number; changed: number; bytesBefore: number; bytesAfter: number; done: boolean };

/** Owner answers are original input, not a disposable copy of model working context. */
export function compactTaskTransition(task: Task, kind: string): Task {
  const projected = presentTask(task);
  if (kind !== 'task.answered') return projected;
  const state = task.continuation as { journalOwnerAnswer?: unknown; messages?: { role?: string; content?: unknown }[] } | null;
  if (!state) return projected;
  const message = state?.messages?.at(-1);
  const input = state?.journalOwnerAnswer ?? (message?.role === 'user' && typeof message.content === 'string' ? JSON.parse(message.content) : undefined);
  if (!input || typeof input !== 'object' || typeof (input as { question?: unknown }).question !== 'string' || (input as { question: string }).question.length > 2000) throw new Error('An answered transition is missing its original owner input.');
  const original = input as { question: string; answer: unknown };
  const journalOwnerAnswer = { question: original.question, answer: parseOwnerAnswer(original.answer) };
  return { ...projected, continuation: { ...(projected.continuation as object), journalOwnerAnswer } };
}

/** Rewrite presentation copies only. Canonical tasks, operations and model evidence remain intact. */
export function compactTaskTransitionBatch(db: Database.Database, after = 0, limit = 8): JournalCompaction {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 32) throw new Error('Invalid transition compaction cursor or batch size.');
  const read = db.prepare('SELECT sequence,task_id AS taskId,revision,kind,value FROM task_transition WHERE sequence>? ORDER BY sequence LIMIT 1');
  const write = db.prepare('UPDATE task_transition SET value=? WHERE sequence=? AND value=?');
  return db.transaction(() => {
    const result: JournalCompaction = { after, scanned: 0, changed: 0, bytesBefore: 0, bytesAfter: 0, done: false };
    for (let index = 0; index < limit; index++) {
      const row = read.get(result.after) as { sequence: number; taskId: string; revision: number; kind: string; value: string } | undefined;
      if (!row) { result.done = true; break; }
      const task = JSON.parse(row.value) as Task;
      if (task.id !== row.taskId || task.revision !== row.revision) throw new Error(`Transition identity mismatch at sequence ${row.sequence}.`);
      const compact = JSON.stringify(compactTaskTransition(task, row.kind));
      result.bytesBefore += Buffer.byteLength(row.value); result.bytesAfter += Buffer.byteLength(compact);
      if (compact !== row.value) {
        if (write.run(compact, row.sequence, row.value).changes !== 1) throw new Error('Transition changed while compacting its presentation.');
        result.changed++;
      }
      result.after = row.sequence; result.scanned++;
    }
    if (!result.done) result.done = !read.get(result.after);
    return result;
  })();
}

/** Export a consistent compact SQLite snapshot without copying its unused pages. */
export function compactDatabaseCopy(db: Database.Database, destination: string) {
  if (db.inTransaction) throw new Error('A compact database copy must run outside a transaction.');
  if (!destination || destination.includes('\0')) throw new Error('Provide a database copy destination.');
  // SQLite refuses an existing nonempty destination. Bind the path as data.
  copyDatabase(db, destination);
  // Cursor identities include implicit rowids. Verify the exported mapping rather
  // than relying on VACUUM behavior across storage-engine upgrades.
  const alias = `ada_compact_${randomUUID().replaceAll('-', '')}`;
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  db.prepare(`ATTACH DATABASE ? AS ${alias}`).run(destination);
  try {
    const tables = db.prepare("SELECT name FROM pragma_table_list WHERE schema='main' AND type IN ('table','shadow') AND wr=0 AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    for (const { name } of tables) {
      const columns = db.prepare(`PRAGMA main.table_info(${quote(name)})`).all() as { name: string; pk: number }[];
      const primary = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk);
      const fields = ['rowid', ...(primary.length ? primary : columns).map(column => quote(column.name))].join(',');
      const original = `SELECT ${fields} FROM main.${quote(name)}`, copy = `SELECT ${fields} FROM ${alias}.${quote(name)}`;
      if (db.prepare(`SELECT 1 FROM (${original} EXCEPT ${copy}) LIMIT 1`).get() ||
        db.prepare(`SELECT 1 FROM (${copy} EXCEPT ${original}) LIMIT 1`).get()) throw new Error(`The compact copy changed rowid cursor identities in ${name}. Keep the original database.`);
    }
  } finally { db.exec(`DETACH DATABASE ${alias}`); }
}
