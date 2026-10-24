import type Database from 'better-sqlite3';
import { existsSync, renameSync, unlinkSync, openSync, closeSync, fsyncSync, statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import { compactDatabaseCopy } from './work/journal-compaction.ts';

const files = (path: string) => ({ previous: `${path}.context-previous`, compact: `${path}.context-compact` });

/** The previous file remains complete until its verified replacement has its final name. */
export function recoverContextReclamation(path: string) {
  if (path === ':memory:') return;
  const { previous, compact } = files(path);
  if (!existsSync(path) && existsSync(previous)) renameSync(previous, path);
  // Only the single storage owner calls this, before opening its database.
  if (existsSync(path) && existsSync(compact)) unlinkSync(compact);
}

export function finishContextReclamation(db: Database.Database, path: string) {
  if (path === ':memory:') return;
  const { previous } = files(path);
  if (existsSync(previous) && db.pragma('quick_check', { simple:true }) === 'ok') unlinkSync(previous);
}

/** Reclaim file space only during orderly storage shutdown, never on a live request. */
export function closeWithContextReclamation(db: Database.Database, path: string, minimumFreeBytes = 128 * 1024 * 1024) {
  let candidate: string | undefined;
  try {
    if (path === ':memory:' || db.inTransaction) return;
    const page = Number(db.pragma('page_size', { simple: true })), pages = Number(db.pragma('page_count', { simple: true })), free = Number(db.pragma('freelist_count', { simple: true }));
    if (free * page < minimumFreeBytes || free < pages * 0.3) return;
    const names = files(path);
    // A retained recovery file needs review, not an overwrite.
    if (existsSync(names.previous) || existsSync(names.compact)) return;
    const disk = statfsSync(dirname(path));
    if (disk.bavail * disk.bsize < (pages - free) * page + 64 * 1024 * 1024) return;
    if ((db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[])[0]?.busy !== 0) return;
    candidate = names.compact;
    compactDatabaseCopy(db, candidate);
    const file = openSync(candidate, 'r+');
    try { fsyncSync(file); } finally { closeSync(file); }
    db.close();
    renameSync(path, names.previous);
    try { renameSync(candidate, path); }
    catch (error) { renameSync(names.previous, path); throw error; }
    candidate = undefined;
    unlinkSync(names.previous);
  } catch {
    // The original remains authoritative if allocation, verification or replacement fails.
    console.error('Context file reclamation deferred. The retained database was preserved.');
  } finally {
    if (db.open) db.close();
    if (candidate && existsSync(candidate)) { try { unlinkSync(candidate); } catch { /* Retry after storage restarts. */ } }
  }
}
