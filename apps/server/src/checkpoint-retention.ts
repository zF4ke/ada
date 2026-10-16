import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { openDatabase } from './security/database.ts';

export const checkpointRetentionPolicy = { maximumUnpinned: 1, maximumUnpinnedBytes: 1024 ** 3, minimumFreeBytes: 512 * 1024 ** 2 };
export type CheckpointRetentionPolicy = typeof checkpointRetentionPolicy;
export type RetentionPoint = { id: string; createdAt: string; bytes: number; pinned: boolean };
const identity = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** VACUUM INTO copies live pages, including WAL state, rather than the old file's free pages. */
export function checkpointDatabaseBytes(path: string): number {
  const db = openDatabase(path, { readonly: true, fileMustExist: true });
  try {
    const pageSize = Number(db.pragma('page_size', { simple: true }));
    const pages = Number(db.pragma('page_count', { simple: true }));
    const free = Number(db.pragma('freelist_count', { simple: true }));
    if (![pageSize, pages, free].every(Number.isSafeInteger) || pageSize < 1 || pages < 1 || free < 0 || free >= pages) throw new Error('Invalid checkpoint page inventory.');
    return (pages - free) * pageSize;
  } finally { db.close(); }
}

/** Runtime rollback references are protected separately from owner-pinned memory copies. */
export async function protectedCheckpoints(directory: string): Promise<Set<string>> {
  const protectedIds = new Set<string>();
  const read = async (path: string, handoff = false) => {
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1_000_000) throw new Error('Invalid checkpoint protection state.');
      const value = JSON.parse(await readFile(path, 'utf8'));
      const entry = value.value ?? value;
      if (handoff && ['committed', 'failed'].includes(entry.phase)) return true;
      const id = entry.checkpointId;
      if (typeof id === 'string' && identity.test(id)) protectedIds.add(id);
      return true;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; return false; }
  };
  for (const path of ['runtime-releases/active.json', 'runtime-releases/active.json.recovery', 'engine-releases/active.json', 'engine-releases/active.json.recovery']) await read(join(directory, path));
  const root = join(directory, 'engine-releases', 'handoffs');
  let entries: string[];
  try { if ((await lstat(root)).isSymbolicLink()) throw new Error('Engine handoffs cannot be a link.'); entries = await readdir(root); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return protectedIds; throw error; }
  for (const id of entries) {
    if (!identity.test(id)) continue;
    if ((await lstat(join(root, id))).isSymbolicLink()) throw new Error('Engine handoffs cannot be links.');
    if (!await read(join(root, id, 'state.json'), true)) await read(join(root, id, 'state.json.recovery'), true);
  }
  return protectedIds;
}

/** The newest usable fallback and rollback references survive even above the byte budget. */
export function checkpointRemovalCandidates(points: RetentionPoint[], protectedIds: Set<string>, policy: CheckpointRetentionPolicy, reserveNew = false, newestId?: string): string[] {
  const ordered = [...points].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const ordinary = ordered.filter(point => !point.pinned && !protectedIds.has(point.id));
  const keep = new Set<string>(); let bytes = 0;
  const rollback = ordered.filter(point => !point.pinned && protectedIds.has(point.id));
  const count = Math.max(0, policy.maximumUnpinned - rollback.length - (reserveNew ? 1 : 0));
  if (newestId && ordinary.some(point => point.id === newestId)) { keep.add(newestId); bytes = ordinary.find(point => point.id === newestId)!.bytes; }
  for (const point of ordinary) {
    if (keep.has(point.id)) continue;
    if (!keep.size && !rollback.length || keep.size < count && bytes + point.bytes <= policy.maximumUnpinnedBytes) { keep.add(point.id); bytes += point.bytes; }
  }
  return ordinary.filter(point => !keep.has(point.id)).map(point => point.id);
}
