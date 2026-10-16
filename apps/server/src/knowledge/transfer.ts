import type Database from 'better-sqlite3';
import { openDatabase } from '../security/database.ts';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { knowledgeLabel, type KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeCounts, SyncConflict } from '../../../../packages/protocol/src/devices.ts';
import { validateKnowledge, validateSource } from './content.ts';
import type { KnowledgeStore } from './store.ts';

type Revision = Pick<KnowledgeRevision, 'recordId' | 'revisionId' | 'baseRevisionId' | 'kind' | 'origin' | 'recordedAt' | 'validFrom' | 'validUntil' | 'content' | 'links' | 'status'> & { parents: string[]; experience?: unknown };
type Head = { recordId: string; kind: KnowledgeRevision['kind']; heads: string[]; withdrawn: boolean };
type File = { hash: string; bytes: number };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const transferKey = (secret?: string) => secret === undefined ? undefined : createHash('sha256').update('Ada/knowledge-transfer/peer-v1\0').update(secret).digest();
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
function canonical(value: unknown): string {
  const order = (item: unknown): unknown => Array.isArray(item) ? item.map(order) : item && typeof item === 'object' ?
    Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, order(value)])) : item;
  return JSON.stringify(order(value));
}
function portable(record: Revision): Revision {
  const copy = structuredClone(record);
  if (copy.content.kind === 'source') for (const file of copy.content.attachments ?? []) file.path = `sync:${file.hash}`;
  return copy;
}
const fingerprint = (record: Revision) => hash(canonical(portable(record)));

/** Merges portable knowledge without importing executable task state or machine credentials. */
export class KnowledgeTransfer {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore) {}
  summary(): KnowledgeCounts {
    const records = (this.db.prepare('SELECT count(*) AS n FROM knowledge_record WHERE deleted_at IS NULL').get() as { n: number }).n;
    const revisions = (this.db.prepare('SELECT count(*) AS n FROM knowledge_revision r JOIN payload p ON p.payload_id=r.content_payload_id WHERE p.deleted_at IS NULL').get() as { n: number }).n;
    const assets = this.files();
    const sequence = (this.db.prepare('SELECT coalesce(max(sequence),0) AS n FROM memory_change').get() as { n: number }).n;
    return { records, revisions, assets: assets.length, assetBytes: assets.reduce((sum, file) => sum + file.bytes, 0), sequence };
  }
  private files(): File[] {
    return this.db.prepare(`SELECT hash,max(bytes) AS bytes FROM (
      SELECT a.hash,a.bytes FROM knowledge_asset v JOIN managed_asset a USING(hash) JOIN knowledge_revision r USING(revision_id) JOIN knowledge_record k USING(record_id) WHERE k.record_id NOT IN (SELECT record_id FROM knowledge_erasure UNION SELECT record_id FROM knowledge_sync_tombstone)
      UNION ALL SELECT json_extract(a.value,'$.hash'),json_extract(a.value,'$.bytes') FROM knowledge_revision r JOIN knowledge_record k USING(record_id),json_each(r.attributes_json,'$.attachments') a WHERE k.record_id NOT IN (SELECT record_id FROM knowledge_erasure UNION SELECT record_id FROM knowledge_sync_tombstone)
    ) GROUP BY hash ORDER BY hash`).all() as File[];
  }
  asset(hash: string): { path: string; bytes: number } | undefined {
    if (!/^[a-f0-9]{64}$/.test(hash)) invalid('Invalid file identity.');
    if (!this.files().some(file => file.hash === hash)) return undefined;
    const managed = this.db.prepare('SELECT path,bytes FROM managed_asset WHERE hash=?').get(hash) as { path: string; bytes: number } | undefined;
    if (managed) return managed;
    return this.db.prepare(`SELECT json_extract(a.value,'$.path') AS path,json_extract(a.value,'$.bytes') AS bytes
      FROM knowledge_revision r JOIN knowledge_record k USING(record_id),json_each(r.attributes_json,'$.attachments') a
      WHERE k.record_id NOT IN (SELECT record_id FROM knowledge_erasure UNION SELECT record_id FROM knowledge_sync_tombstone) AND json_extract(a.value,'$.hash')=? LIMIT 1`).get(hash) as { path: string; bytes: number } | undefined;
  }
  private revision(id: string): Revision {
    const row = this.db.prepare(`SELECT r.record_id AS recordId,r.revision_id AS revisionId,r.base_revision_id AS baseRevisionId,k.kind,r.origin_kind AS origin,
      r.recorded_at AS recordedAt,r.valid_from AS validFrom,r.valid_until AS validUntil,r.status,p.inline_text AS body,r.attributes_json AS attributes
      FROM knowledge_revision r JOIN knowledge_record k USING(record_id) JOIN payload p ON p.payload_id=r.content_payload_id WHERE revision_id=?`).get(id) as
      Omit<Revision, 'content' | 'links' | 'parents'> & { body: string; attributes: string };
    const { body, attributes, ...value } = row;
    const links = this.db.prepare(`SELECT target_record_id AS recordId,target_revision_id AS revisionId,role,span_start AS start,span_end AS end,span_quote AS quote FROM knowledge_link WHERE owner_revision_id=? ORDER BY ordinal`).all(id) as
      { recordId: string; revisionId: string | null; role: KnowledgeRevision['links'][number]['role']; start: number | null; end: number | null; quote: string | null }[];
    const parents = (this.db.prepare('SELECT parent_revision_id AS id FROM knowledge_sync_parent WHERE revision_id=? ORDER BY parent_revision_id').all(id) as { id: string }[]).map(row => row.id);
    const content = row.kind === 'source' ? { ...JSON.parse(attributes), kind: 'source', text: body, origin: row.origin } : JSON.parse(body);
    const result: Revision = { ...value, content, parents, links: links.map(link => ({ recordId: link.recordId, role: link.role, ...(link.revisionId ? { revisionId: link.revisionId } : {}),
      ...(link.start !== null ? { span: { start: link.start, end: link.end!, quote: link.quote! } } : {}) })) };
    if (content.kind === 'experience') {
      result.experience = this.knowledge.experienceContext(id, content);
    }
    return result;
  }
  writeSnapshot(path: string, secret?: string) {
    const output = openDatabase(path, {}, transferKey(secret));
    try {
      output.pragma('journal_mode = DELETE');
      output.exec(`CREATE TABLE meta(value TEXT NOT NULL); CREATE TABLE records(id TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE revisions(id TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE assets(hash TEXT PRIMARY KEY,bytes INTEGER NOT NULL);
        CREATE TABLE erased(id TEXT PRIMARY KEY,at TEXT NOT NULL); CREATE TABLE erased_identity(namespace_hash TEXT NOT NULL,external_id_hash TEXT NOT NULL,PRIMARY KEY(namespace_hash,external_id_hash));`);
      return this.db.transaction(() => output.transaction(() => {
        const summary = this.summary(); output.prepare('INSERT INTO meta VALUES(?)').run(JSON.stringify({ format: 1, ...summary }));
        for (const row of this.db.prepare('SELECT record_id AS id,kind,current_revision_id AS revision,deleted_at AS deleted FROM knowledge_record WHERE record_id NOT IN (SELECT record_id FROM knowledge_erasure UNION SELECT record_id FROM knowledge_sync_tombstone)').all() as { id: string; kind: Head['kind']; revision: string; deleted: string | null }[]) {
          const heads = (this.db.prepare('SELECT revision_id AS id FROM knowledge_sync_conflict WHERE record_id=? ORDER BY revision_id').all(row.id) as { id: string }[]).map(item => item.id);
          output.prepare('INSERT INTO records VALUES(?,?)').run(row.id, JSON.stringify({ recordId: row.id, kind: row.kind, heads: heads.length ? heads : [row.revision], withdrawn: Boolean(row.deleted) } satisfies Head));
        }
        for (const row of this.db.prepare(`SELECT r.revision_id AS id FROM knowledge_revision r JOIN payload p ON p.payload_id=r.content_payload_id
          WHERE p.deleted_at IS NULL AND r.record_id NOT IN (SELECT record_id FROM knowledge_erasure UNION SELECT record_id FROM knowledge_sync_tombstone) ORDER BY r.rowid`).all() as { id: string }[]) {
          output.prepare('INSERT INTO revisions VALUES(?,?)').run(row.id, canonical(portable(this.revision(row.id))));
        }
        for (const file of this.files()) output.prepare('INSERT INTO assets VALUES(?,?)').run(file.hash, file.bytes);
        output.exec('PRAGMA user_version=1');
        for (const row of this.db.prepare('SELECT record_id AS id,deleted_at AS at FROM knowledge_erasure UNION SELECT record_id,deleted_at FROM knowledge_sync_tombstone').all() as { id: string; at: string }[]) output.prepare('INSERT OR IGNORE INTO erased VALUES(?,?)').run(row.id, row.at);
        for (const row of this.db.prepare('SELECT namespace_hash,external_id_hash FROM erased_source_identity UNION SELECT namespace_hash,external_id_hash FROM knowledge_sync_erased_identity').all() as { namespace_hash: string; external_id_hash: string }[]) output.prepare('INSERT OR IGNORE INTO erased_identity VALUES(?,?)').run(row.namespace_hash, row.external_id_hash);
        return summary;
      })())();
    } finally { output.close(); }
  }
  private open(path: string, secret?: string) {
    const remote = openDatabase(path, { readonly: true, fileMustExist: true }, transferKey(secret));
    try {
      remote.pragma('trusted_schema=OFF');
      const schema = remote.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
      if (canonical(schema) !== canonical(['assets', 'erased', 'erased_identity', 'meta', 'records', 'revisions'].map(name => ({ name, type: 'table' }))) || remote.pragma('user_version', { simple: true }) !== 1 || remote.pragma('integrity_check', { simple: true }) !== 'ok') invalid('The knowledge transfer is invalid or incompatible.');
      const meta = remote.prepare('SELECT value FROM meta').all() as { value: string }[];
      if (meta.length !== 1 || JSON.parse(meta[0]!.value).format !== 1) invalid('Invalid knowledge transfer format.');
      return remote;
    } catch (error) { remote.close(); throw error; }
  }
  inspectSnapshot(path: string, secret?: string) {
    const remote = this.open(path, secret);
    try {
      const erased = remote.prepare('SELECT id,at FROM erased').all() as { id: string; at: string }[];
      const assets = remote.prepare('SELECT hash,bytes FROM assets').all() as File[];
      if (erased.some(row => !uuid.test(row.id) || !Number.isFinite(Date.parse(row.at))) || assets.some(file => !/^[a-f0-9]{64}$/.test(file.hash) || !Number.isSafeInteger(file.bytes) || file.bytes < 0)) invalid('Invalid transferred identities.');
      const identities = [...remote.prepare('SELECT namespace_hash,external_id_hash FROM erased_identity').all(), ...this.db.prepare('SELECT namespace_hash,external_id_hash FROM erased_source_identity UNION SELECT namespace_hash,external_id_hash FROM knowledge_sync_erased_identity').all()] as { namespace_hash: string; external_id_hash: string }[];
      for (const row of identities) if (![row.namespace_hash, row.external_id_hash].every(value => /^[a-f0-9]{64}$/.test(value))) invalid('Invalid erased source identity.');
      const erasedIdentities = new Set(identities.map(row => `${row.namespace_hash}:${row.external_id_hash}`));
      const erasedExternal = (external?: { namespace: string; id: string }) => Boolean(external && erasedIdentities.has(`${hash(external.namespace)}:${hash(external.id)}`));
      const alreadyErased = new Set(this.knowledge.erasedRecords());
      const incoming = (remote.prepare('SELECT id,value FROM revisions').all() as { id: string; value: string }[]).map(row => {
        const item = JSON.parse(row.value) as Revision;
        if (item.revisionId !== row.id || !Array.isArray(item.parents) || !Array.isArray(item.links) || ![item.recordId, item.revisionId, ...(item.baseRevisionId ? [item.baseRevisionId] : []), ...item.parents].every(id => typeof id === 'string' && uuid.test(id)) || item.content?.kind !== item.kind || !['owner', 'import', 'observation', 'inference'].includes(item.origin) || !['current', 'superseded', 'proposed', 'disputed'].includes(item.status ?? '') || !Number.isFinite(Date.parse(item.recordedAt)) || [item.validFrom, item.validUntil].some(date => date !== null && !Number.isFinite(Date.parse(date)))) invalid('Invalid transferred knowledge revision.');
        if (item.kind === 'source') { validateSource(item.content); if (item.content.kind !== 'source' || item.content.origin !== item.origin || item.links.length) invalid('Invalid source provenance.'); }
        else validateKnowledge(item.content, item.links);
        const existing = this.db.prepare('SELECT record_id FROM knowledge_revision WHERE revision_id=?').get(item.revisionId);
        if (existing && !alreadyErased.has(item.recordId) && fingerprint(this.revision(item.revisionId)) !== fingerprint(item)) invalid('A transferred revision changed after it was recorded.');
        return item;
      });
      if (incoming.length > 250_000) invalid('This knowledge transfer exceeds the supported record count.');
      const revisions = new Map(incoming.map(item => [item.revisionId, item]));
      const heads = (remote.prepare('SELECT id,value FROM records').all() as { id: string; value: string }[]).map(row => {
        const head = JSON.parse(row.value) as Head;
        if (head.recordId !== row.id || !uuid.test(head.recordId) || typeof head.withdrawn !== 'boolean' || !Array.isArray(head.heads) || !head.heads.length || head.heads.some(id => revisions.get(id)?.recordId !== head.recordId || revisions.get(id)?.kind !== head.kind)) invalid('Invalid transferred record head.');
        const existing = this.db.prepare('SELECT kind FROM knowledge_record WHERE record_id=?').get(head.recordId) as { kind: string } | undefined;
        if (existing && existing.kind !== head.kind) invalid('A transferred record changed its kind.');
        return head;
      });
      const records = new Set(heads.map(head => head.recordId)), visiting = new Set<string>(), visited = new Set<string>();
      const ancestor = (id: string) => {
        // Snapshot row order is not authority. Walk deep histories without using the call stack.
        const pending = [{ id, leaving: false }];
        while (pending.length) {
          const frame = pending.pop()!;
          if (frame.leaving) { visiting.delete(frame.id); visited.add(frame.id); continue; }
          if (visited.has(frame.id)) continue;
          if (visiting.has(frame.id)) invalid('Transferred revision history contains a cycle.');
          visiting.add(frame.id);
          const item = revisions.get(frame.id)!;
          const parents = [...item.parents, ...(item.baseRevisionId ? [item.baseRevisionId] : [])];
          for (const parent of parents) {
            const revision = revisions.get(parent);
            if (!revision || revision.recordId !== item.recordId) invalid('Transferred revision history is incomplete.');
          }
          pending.push({ id: frame.id, leaving: true });
          for (let index = parents.length - 1; index >= 0; index--) pending.push({ id: parents[index]!, leaving: false });
        }
      };
      for (const item of incoming) {
        if (!records.has(item.recordId)) invalid('A transferred revision has no record.');
        ancestor(item.revisionId);
        for (const link of item.links) if (!records.has(link.recordId) || link.revisionId && revisions.get(link.revisionId)?.recordId !== link.recordId) invalid('Transferred knowledge has missing evidence.');
      }
      const localErased = new Set([...this.knowledge.erasedRecords(), ...erased.map(row => row.id)]);
      if (erasedIdentities.size) {
        for (const item of incoming) if (item.content.kind === 'source' && erasedExternal(item.content.external)) localErased.add(item.recordId);
        for (const row of this.db.prepare("SELECT r.record_id AS id,r.attributes_json AS attributes FROM knowledge_revision r JOIN knowledge_record k USING(record_id) WHERE k.kind='source' AND json_extract(r.attributes_json,'$.external') IS NOT NULL AND r.record_id NOT IN (SELECT record_id FROM knowledge_erasure)").all() as { id: string; attributes: string }[]) {
          if (erasedExternal(JSON.parse(row.attributes).external)) localErased.add(row.id);
        }
      }
      let grew = true;
      while (grew) { grew = false; for (const item of incoming) if (!localErased.has(item.recordId) && item.links.some(link => localErased.has(link.recordId))) { localErased.add(item.recordId); grew = true; } }
      const allowedAssets = new Set<string>();
      for (const revision of incoming) {
        if (localErased.has(revision.recordId)) continue;
        if (revision.content.kind === 'asset') allowedAssets.add(revision.content.hash);
        if (revision.content.kind === 'source') for (const file of revision.content.attachments ?? []) allowedAssets.add(file.hash);
      }
      return { erased: [...localErased], localErasureRoots: [...localErased].filter(id => Boolean(this.db.prepare('SELECT 1 FROM knowledge_record WHERE record_id=? AND record_id NOT IN (SELECT record_id FROM knowledge_erasure)').get(id))), assets: assets.filter(file => allowedAssets.has(file.hash)) };
    } finally { remote.close(); }
  }
  private ancestor(older: string, newer: string) {
    return Boolean(this.db.prepare(`WITH RECURSIVE ancestors(id) AS (
      SELECT ? UNION SELECT r.base_revision_id FROM ancestors a JOIN knowledge_revision r ON r.revision_id=a.id WHERE r.base_revision_id IS NOT NULL
      UNION SELECT p.parent_revision_id FROM ancestors a JOIN knowledge_sync_parent p ON p.revision_id=a.id
    ) SELECT 1 FROM ancestors WHERE id=?`).get(newer, older));
  }
  mergeSnapshot(path: string, assetRoot: string, secret?: string) {
    const plan = this.inspectSnapshot(path, secret);
    if (plan.localErasureRoots.length) invalid('Erase matching local source identities before merging this transfer.');
    const remote = this.open(path, secret);
    try { return this.db.transaction(() => {
      const erased = new Set([...this.knowledge.erasedRecords(), ...plan.erased]);
      let deletionChanged = false;
      for (const row of remote.prepare('SELECT id,at FROM erased').all() as { id: string; at: string }[]) {
        if (!uuid.test(row.id) || !Number.isFinite(Date.parse(row.at))) invalid('Invalid deletion marker.');
        erased.add(row.id); deletionChanged = Boolean(this.db.prepare('INSERT OR IGNORE INTO knowledge_sync_tombstone VALUES(?,?)').run(row.id, row.at).changes) || deletionChanged;
      }
      for (const row of remote.prepare('SELECT namespace_hash,external_id_hash FROM erased_identity').all() as { namespace_hash: string; external_id_hash: string }[]) {
        if (![row.namespace_hash, row.external_id_hash].every(value => /^[a-f0-9]{64}$/.test(value))) invalid('Invalid erased source identity.');
        deletionChanged = Boolean(this.db.prepare('INSERT OR IGNORE INTO knowledge_sync_erased_identity VALUES(?,?)').run(row.namespace_hash, row.external_id_hash).changes) || deletionChanged;
      }
      const rows = remote.prepare('SELECT value FROM revisions ORDER BY rowid').all() as { value: string }[];
      if (rows.length > 250_000) invalid('This knowledge transfer exceeds the supported record count.');
      const incoming = rows.map(row => JSON.parse(row.value) as Revision);
      for (const item of incoming) {
        if (![item.recordId, item.revisionId, ...(item.baseRevisionId ? [item.baseRevisionId] : []), ...item.parents].every(id => typeof id === 'string' && uuid.test(id)) ||
          item.content?.kind !== item.kind || !['owner', 'import', 'observation', 'inference'].includes(item.origin) ||
          !['current', 'superseded', 'proposed', 'disputed'].includes(item.status ?? '') || !Number.isFinite(Date.parse(item.recordedAt)) ||
          [item.validFrom, item.validUntil].some(date => date !== null && !Number.isFinite(Date.parse(date)))) invalid('Invalid transferred knowledge revision.');
        if (item.kind === 'source') { validateSource(item.content); if (item.content.kind !== 'source' || item.content.origin !== item.origin || item.links.length) invalid('Invalid original source provenance.'); }
        else validateKnowledge(item.content, item.links);
      }
      // Deleted evidence must also erase derivatives that arrive from an older peer.
      let grew = true;
      while (grew) { grew = false; for (const item of incoming) if (!erased.has(item.recordId) && item.links.some(link => erased.has(link.recordId))) { erased.add(item.recordId); grew = true; } }
      for (const id of erased) deletionChanged = Boolean(this.db.prepare('INSERT OR IGNORE INTO knowledge_sync_tombstone VALUES(?,?)').run(id, new Date().toISOString()).changes) || deletionChanged;
      const heads = (remote.prepare('SELECT value FROM records ORDER BY id').all() as { value: string }[]).map(row => JSON.parse(row.value) as Head).filter(row => !erased.has(row.recordId));
      const sequence = Number(this.db.prepare('INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES(?,?,?)').run(randomUUID(), 'knowledge-sync', new Date().toISOString()).lastInsertRowid);
      const newRows: Revision[] = [];
      for (const head of heads) {
        if (!uuid.test(head.recordId) || !Array.isArray(head.heads) || !head.heads.length || head.heads.some(id => !uuid.test(id)) || typeof head.withdrawn !== 'boolean') invalid('Invalid transferred record head.');
        const before = this.db.prepare('SELECT kind FROM knowledge_record WHERE record_id=?').get(head.recordId) as { kind: string } | undefined;
        if (before && before.kind !== head.kind) invalid('A transferred record changed its kind.');
        if (!before) this.db.prepare('INSERT INTO knowledge_record VALUES(?,?,?,NULL)').run(head.recordId, head.kind, head.heads[0]);
      }
      for (const item of incoming.filter(item => !erased.has(item.recordId))) {
        const before = this.db.prepare('SELECT 1 FROM knowledge_revision WHERE revision_id=?').get(item.revisionId);
        if (before) { if (fingerprint(this.revision(item.revisionId)) !== fingerprint(item)) invalid('A transferred revision conflicts with its immutable identity.'); continue; }
        const content = structuredClone(item.content);
        if (content.kind === 'source') for (const file of content.attachments ?? []) file.path = join(assetRoot, file.hash.slice(0, 2), file.hash);
        const body = content.kind === 'source' ? content.text : JSON.stringify(content);
        const attributes = content.kind === 'source' ? Object.fromEntries(Object.entries(content).filter(([key]) => !['kind', 'text', 'origin'].includes(key))) : {};
        const payloadId = randomUUID(); this.db.prepare('INSERT INTO payload VALUES(?,?,?,NULL,?,?,NULL)').run(payloadId, item.kind === 'source' ? 'text/plain' : 'application/json', body, hash(body), Buffer.byteLength(body));
        const number = (this.db.prepare('SELECT coalesce(max(revision_number),0)+1 AS n FROM knowledge_revision WHERE record_id=?').get(item.recordId) as { n: number }).n;
        this.db.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,base_revision_id,change_sequence,content_payload_id,origin_kind,status,recorded_at,valid_from,valid_until,attributes_json)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(item.revisionId, item.recordId, number, item.baseRevisionId, sequence, payloadId, item.origin, item.status, item.recordedAt, item.validFrom, item.validUntil, JSON.stringify(attributes));
        if (item.kind === 'experience') {
          if (!item.experience || typeof item.experience !== 'object' || (item.experience as { taskId?: string }).taskId !== (item.content as { taskId: string }).taskId) invalid('Transferred experience has no task provenance.');
          this.db.prepare('INSERT INTO knowledge_sync_experience VALUES(?,?)').run(item.revisionId, JSON.stringify(item.experience));
        }
        newRows.push(item);
      }
      for (const item of newRows) for (const parent of item.parents) {
        const owner = this.db.prepare('SELECT record_id AS id FROM knowledge_revision WHERE revision_id=?').get(parent) as { id: string } | undefined;
        if (owner?.id !== item.recordId) invalid('A merge parent belongs to another record.');
        this.db.prepare('INSERT INTO knowledge_sync_parent VALUES(?,?)').run(item.revisionId, parent);
      }
      for (const item of newRows) this.knowledge.importLinks(item.revisionId, item.content, item.links);
      for (const head of heads) {
        const before = this.db.prepare('SELECT current_revision_id AS id,deleted_at AS deleted FROM knowledge_record WHERE record_id=?').get(head.recordId) as { id: string; deleted: string | null };
        const local = (this.db.prepare('SELECT revision_id AS id FROM knowledge_sync_conflict WHERE record_id=?').all(head.recordId) as { id: string }[]).map(row => row.id);
        const all = [...new Set([before.id, ...local, ...head.heads])];
        const leaves = all.filter(id => !all.some(other => id !== other && this.ancestor(id, other))).sort();
        const selected = leaves[0]!;
        for (const id of all) if (!(this.db.prepare('SELECT record_id AS id FROM knowledge_revision WHERE revision_id=?').get(id) as { id: string } | undefined)?.id || (this.db.prepare('SELECT record_id AS id FROM knowledge_revision WHERE revision_id=?').get(id) as { id: string }).id !== head.recordId) invalid('Missing transferred record head.');
        this.db.prepare('DELETE FROM knowledge_sync_conflict WHERE record_id=?').run(head.recordId);
        if (leaves.length > 1) for (const id of leaves) this.db.prepare('INSERT INTO knowledge_sync_conflict VALUES(?,?)').run(head.recordId, id);
        const withdrawn = head.withdrawn && head.heads.includes(selected) || Boolean(before.deleted) && selected === before.id;
        this.db.prepare('UPDATE knowledge_record SET current_revision_id=?,deleted_at=? WHERE record_id=?').run(selected, withdrawn ? new Date().toISOString() : null, head.recordId);
        if (before.id !== selected || newRows.some(item => item.recordId === head.recordId) || canonical([...local].sort()) !== canonical(leaves.length > 1 ? leaves : []) || Boolean(before.deleted) !== withdrawn) this.knowledge.publishTransfer(sequence, head.recordId, selected);
        const value = this.knowledge.inspect(head.recordId);
        if (value?.content.kind === 'source' && value.content.external) {
          this.db.prepare('INSERT OR IGNORE INTO source_identity VALUES(?,?,?)').run(value.content.external.namespace, value.content.external.id, head.recordId);
        }
      }
      // A received snapshot can be replayed safely after a lost acknowledgement.
      if (!deletionChanged && !newRows.length && !(this.db.prepare('SELECT 1 FROM knowledge_change_record WHERE change_sequence=?').get(sequence))) this.db.prepare('DELETE FROM memory_change WHERE sequence=?').run(sequence);
      if ((this.db.pragma('foreign_key_check') as unknown[]).length) invalid('Transferred knowledge has missing dependencies.');
      return { added: newRows.length, conflicts: this.conflicts().length };
    })(); } finally { remote.close(); }
  }
  conflicts(): SyncConflict[] {
    const records = this.db.prepare('SELECT DISTINCT record_id AS id FROM knowledge_sync_conflict WHERE record_id NOT IN (SELECT record_id FROM knowledge_sync_tombstone)').all() as { id: string }[];
    return records.map(row => ({ recordId: row.id, label: knowledgeLabel(this.revision((this.db.prepare('SELECT current_revision_id AS id FROM knowledge_record WHERE record_id=?').get(row.id) as { id: string }).id).content),
      revisions: (this.db.prepare('SELECT revision_id AS id FROM knowledge_sync_conflict WHERE record_id=? ORDER BY revision_id').all(row.id) as { id: string }[]).map(item => { const revision = this.revision(item.id); return { revisionId: item.id, label: knowledgeLabel(revision.content), recordedAt: revision.recordedAt }; }) }));
  }
  resolve(recordId: string, revisionId: string) {
    return this.db.transaction(() => {
      if (!uuid.test(recordId) || !uuid.test(revisionId) || !this.db.prepare('SELECT 1 FROM knowledge_sync_conflict WHERE record_id=? AND revision_id=?').get(recordId, revisionId)) invalid('This memory conflict has changed.');
      const selected = this.revision(revisionId), before = (this.db.prepare('SELECT current_revision_id AS id FROM knowledge_record WHERE record_id=?').get(recordId) as { id: string }).id;
      const parents = (this.db.prepare('SELECT revision_id AS id FROM knowledge_sync_conflict WHERE record_id=?').all(recordId) as { id: string }[]).map(row => row.id);
      const id = randomUUID(), sequence = Number(this.db.prepare('INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES(?,?,?)').run(randomUUID(), 'owner-sync-resolution', new Date().toISOString()).lastInsertRowid);
      const original = this.db.prepare('SELECT content_payload_id AS payload,attributes_json AS attributes FROM knowledge_revision WHERE revision_id=?').get(revisionId) as { payload: string; attributes: string };
      const number = (this.db.prepare('SELECT max(revision_number)+1 AS n FROM knowledge_revision WHERE record_id=?').get(recordId) as { n: number }).n;
      this.db.prepare(`INSERT INTO knowledge_revision VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, recordId, number, before, sequence, original.payload, selected.origin, selected.status, selected.validFrom, selected.validUntil, new Date().toISOString(), original.attributes);
      for (const parent of parents) this.db.prepare('INSERT INTO knowledge_sync_parent VALUES(?,?)').run(id, parent);
      if (selected.experience) this.db.prepare('INSERT INTO knowledge_sync_experience VALUES(?,?)').run(id, JSON.stringify(selected.experience));
      this.knowledge.importLinks(id, selected.content, selected.links);
      this.db.prepare('UPDATE knowledge_record SET current_revision_id=? WHERE record_id=?').run(id, recordId);
      this.db.prepare('DELETE FROM knowledge_sync_conflict WHERE record_id=?').run(recordId);
      this.knowledge.publishTransfer(sequence, recordId, id);
    })();
  }
}
export type TransferMethod = keyof KnowledgeTransfer;
export type TransferRequest = { [K in TransferMethod]: { method: K; args: Parameters<KnowledgeTransfer[K]> } }[TransferMethod];
export function executeTransfer(store: KnowledgeTransfer, request: TransferRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
