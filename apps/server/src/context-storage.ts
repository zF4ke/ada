import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

type Kind = 'offer' | 'operation' | 'interpretation' | 'task-context';
type Envelope = { $adaContext: { version: 1; hash: string; bytes: number }; model?: string };
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const prefix = '{"$adaContext":';
const targets = [
  { kind: 'offer', table: 'knowledge_offer', key: 'offer_id', column: 'value', filter: '1' },
  { kind: 'operation', table: 'operation', key: 'operation_id', column: 'request', filter: "adapter='model'" },
  { kind: 'interpretation', table: 'interpretation_attempt', key: 'attempt_id', column: 'request', filter: '1' },
] as const;

/** Content-defined boundaries keep unchanged suffixes shareable after an insertion. */
function* chunks(bytes: Buffer) {
  let start = 0, rolling = 0;
  for (let end = 0; end < bytes.length; end++) {
    rolling = ((rolling << 1) + Math.imul(bytes[end]! + 1, 0x9e3779b1)) >>> 0;
    const size = end + 1 - start;
    if (size >= 2048 && ((rolling & 8191) === 0 || size === 32768)) {
      yield bytes.subarray(start, end + 1); start = end + 1; rolling = 0;
    }
  }
  if (start < bytes.length) yield bytes.subarray(start);
}

export function readContextJson(db: Database.Database, value: string): string {
  if (!value.startsWith(prefix)) return value;
  const envelope = (JSON.parse(value) as Envelope).$adaContext;
  if (envelope?.version !== 1 || !/^[a-f0-9]{64}$/.test(envelope.hash) || !Number.isSafeInteger(envelope.bytes) || envelope.bytes < 1) throw new Error('Invalid stored context reference.');
  const document = db.prepare('SELECT bytes,chunks FROM context_document WHERE hash=?').get(envelope.hash) as { bytes: number; chunks: string } | undefined;
  if (!document || document.bytes !== envelope.bytes) throw new Error('Stored context document is missing or damaged.');
  const ids: unknown = JSON.parse(document.chunks);
  if (!Array.isArray(ids) || ids.length > Math.ceil(document.bytes / 2048) + 1) throw new Error('Invalid stored context manifest.');
  const parts: Buffer[] = []; let total = 0;
  const read = db.prepare('SELECT bytes,data FROM context_chunk WHERE hash=?');
  for (const id of ids) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid stored context block reference.');
    const row = read.get(id) as { bytes: number; data: Buffer } | undefined;
    if (!row || row.bytes < 1 || row.bytes > 32768) throw new Error('Stored context block is missing.');
    const part = inflateRawSync(row.data, { maxOutputLength: 32768 });
    if (part.length !== row.bytes || digest(part) !== id || (total += part.length) > document.bytes) throw new Error('Stored context block failed verification.');
    parts.push(part);
  }
  const bytes = Buffer.concat(parts, total);
  if (total !== document.bytes || digest(bytes) !== envelope.hash) throw new Error('Stored context failed verification.');
  return bytes.toString('utf8');
}

/** Call inside the same transaction that writes the owning row. No source text is discarded. */
export function storeContextJson(db: Database.Database, kind: Kind, owner: string, value: string): string {
  if (!db.inTransaction) throw new Error('Context storage requires its owning write transaction.');
  if (value.startsWith(prefix)) throw new Error('Context storage expects original JSON, not a reference.');
  const bytes = Buffer.from(value);
  db.prepare('DELETE FROM context_reference WHERE kind=? AND owner=?').run(kind, owner);
  if (bytes.length < 4096 && kind !== 'task-context') return value;
  const hash = digest(bytes);
  if (!db.prepare('SELECT 1 FROM context_document WHERE hash=?').get(hash)) {
    const ids: string[] = [];
    const insert = db.prepare('INSERT OR IGNORE INTO context_chunk VALUES(?,?,?)');
    const exists = db.prepare('SELECT 1 FROM context_chunk WHERE hash=?');
    for (const part of chunks(bytes)) {
      const id = digest(part); ids.push(id);
      if (!exists.get(id)) insert.run(id, part.length, deflateRawSync(part, { level: 3 }));
    }
    db.prepare('INSERT INTO context_document VALUES(?,?,?)').run(hash, bytes.length, JSON.stringify(ids));
    const link = db.prepare('INSERT OR IGNORE INTO context_document_chunk VALUES(?,?)');
    for (const id of ids) link.run(hash, id);
  }
  db.prepare('INSERT INTO context_reference VALUES(?,?,?)').run(kind, owner, hash);
  const model: unknown = kind === 'offer' ? undefined : (JSON.parse(value) as { model?: unknown }).model;
  return JSON.stringify({ $adaContext: { version: 1, hash, bytes: bytes.length }, ...(typeof model === 'string' ? { model } : {}) } satisfies Envelope);
}

/** Erasure calls without a limit; routine maintenance bounds both documents and blocks. */
export function collectContextGarbage(db: Database.Database, limit?: number) {
  return db.transaction(() => {
    const documents = db.prepare(`DELETE FROM context_document WHERE hash IN (SELECT hash FROM context_document d
      WHERE NOT EXISTS(SELECT 1 FROM context_reference r WHERE r.document=d.hash) LIMIT ?)`).run(limit ?? -1).changes;
    const blocks = db.prepare(`DELETE FROM context_chunk WHERE hash IN (SELECT hash FROM context_chunk c
      WHERE NOT EXISTS(SELECT 1 FROM context_document_chunk d WHERE d.chunk=c.hash) LIMIT ?)`).run(limit === undefined ? -1 : limit * 32).changes;
    return { documents, blocks };
  })();
}

/** Convert one legacy row per turn, with an atomic cursor and byte-for-byte verification. */
export function convertContextPage(db: Database.Database) {
  return db.transaction(() => {
    for (const target of targets) {
      const cursor = (db.prepare('SELECT after_rowid AS cursor FROM context_conversion WHERE kind=?').get(target.kind) as { cursor: number } | undefined)?.cursor ?? 0;
      const row = db.prepare(`SELECT rowid AS cursor,${target.key} AS owner,${target.column} AS value FROM ${target.table}
        WHERE rowid>? AND ${target.filter} ORDER BY rowid LIMIT 1`).get(cursor) as { cursor: number; owner: string; value: string } | undefined;
      if (!row) continue;
      let saved = 0;
      if (!row.value.startsWith(prefix) && Buffer.byteLength(row.value) >= 4096) {
        const stored = storeContextJson(db, target.kind, row.owner, row.value);
        if (readContextJson(db, stored) !== row.value) throw new Error('Context conversion changed original JSON.');
        db.prepare(`UPDATE ${target.table} SET ${target.column}=? WHERE rowid=?`).run(stored, row.cursor);
        saved = Buffer.byteLength(row.value) - Buffer.byteLength(stored);
      }
      db.prepare('INSERT INTO context_conversion VALUES(?,?) ON CONFLICT(kind) DO UPDATE SET after_rowid=excluded.after_rowid').run(target.kind, row.cursor);
      return { progressed: true, saved };
    }
    return { progressed: false, saved: 0 };
  })();
}
