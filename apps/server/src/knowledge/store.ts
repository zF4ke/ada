import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { CommandError, type InputCommand } from '../../../../packages/protocol/src/index.ts';
import type { InputKnowledge, KnowledgeBatch, KnowledgeContent, KnowledgeLink, KnowledgeRevision, SourceContent, KnowledgeNeighborhood } from '../../../../packages/protocol/src/knowledge.ts';
import { knowledgeLabel } from '../../../../packages/protocol/src/knowledge.ts';
import { validateKnowledge, validateSource, type KnowledgeReviewDecision } from './content.ts';
import { knowledgeConnections } from './connections.ts';
import { SqlStatements } from '../statements.ts';
import { knowledgeUsage } from './usage.ts';
import { retainWebDocument, type WebOriginal } from './web-retention.ts';
import type { SourceDocument } from '../work/web-sources.ts';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function canonical(value: unknown): string {
  const order = (item: unknown): unknown => Array.isArray(item) ? item.map(order) : item && typeof item === 'object' ?
    Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, order(value)])) : item;
  return JSON.stringify(order(value));
}
const validId = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const conflict = (message: string): never => { throw new CommandError('conflict', message); };
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const exactRoles = new Set(['derived_from', 'supports', 'challenges', 'supersedes', 'choice', 'outcome', 'feedback']);
function passiveArtifactSource(source: SourceContent) {
  if (source.origin === 'observation') return true;
  if (source.origin !== 'import') return false;
  const taskId = source.external?.namespace.match(/^ada\/(?:image|asset)-import\/([a-f0-9-]+)$/)?.[1];
  if (!validId(taskId)) return false;
  try {
    const value = JSON.parse(source.text);
    return value?.taskId === taskId && typeof value.path === 'string' && /^[a-f0-9]{64}$/.test(value.hash) &&
      Number.isSafeInteger(value.bytes) && value.bytes > 0 && /^image\/(?:png|jpeg|webp|gif)$/.test(value.mediaType) &&
      source.external?.id === `${value.path}/${value.hash}`;
  } catch { return false; }
}
export type SourceCapture = { id: string; causeId: string; source: SourceContent; baseRevisionId?: string };

/** Owns canonical knowledge, evidence checks, revision conflicts, and change obligations. */
export class KnowledgeStore {
  private readonly statements: SqlStatements;
  constructor(private readonly db: Database.Database) { this.statements = new SqlStatements(db); }
  connections(recordId: string, revisionId?: string, after = 0, limit = 6) {
    return this.db.transaction(() => knowledgeConnections(this.db, this, recordId, revisionId, after, limit))();
  }
  private syncAvailable() { return Boolean(this.statements.prepare("SELECT 1 FROM sqlite_schema WHERE name='knowledge_sync_tombstone'").get()); }
  private accessible(revisionId: string) {
    return !this.statements.prepare(`WITH RECURSIVE dependencies(revision_id) AS (
      SELECT ? UNION SELECT coalesce(l.target_revision_id,k.current_revision_id)
        FROM dependencies d JOIN knowledge_link l ON l.owner_revision_id=d.revision_id
        JOIN knowledge_record k ON k.record_id=l.target_record_id
    ) SELECT 1 FROM dependencies d LEFT JOIN knowledge_revision r USING(revision_id)
      LEFT JOIN knowledge_record k USING(record_id) LEFT JOIN payload p ON p.payload_id=r.content_payload_id
      WHERE r.revision_id IS NULL OR k.deleted_at IS NOT NULL OR p.payload_id IS NULL OR p.deleted_at IS NOT NULL LIMIT 1`).get(revisionId);
  }
  private requiresReview(recordId: string, revisionId: string) {
    return Boolean(this.statements.prepare("SELECT 1 FROM knowledge_review WHERE record_id=? AND revision_id=? AND reason='evidence-changed' AND state<>'complete' LIMIT 1").get(recordId, revisionId))
      || this.syncAvailable() && Boolean(this.statements.prepare('SELECT 1 FROM knowledge_sync_conflict WHERE record_id=?').get(recordId));
  }
  /** Validate exact identities and dependency accessibility without reading content or links. */
  reference(recordId: string, revisionId?: string) {
    const row = this.statements.prepare(`SELECT k.kind,k.current_revision_id AS currentId,r.record_id AS recordId,r.revision_id AS revisionId,r.status
      FROM knowledge_record k JOIN knowledge_revision r ON r.record_id=k.record_id JOIN payload p ON p.payload_id=r.content_payload_id
      WHERE k.record_id=? AND r.revision_id=coalesce(?,k.current_revision_id) AND k.deleted_at IS NULL AND p.deleted_at IS NULL`).get(recordId, revisionId ?? null) as
      { kind: KnowledgeRevision['kind']; currentId: string; recordId: string; revisionId: string; status: KnowledgeRevision['status'] } | undefined;
    if (!row || !this.accessible(row.revisionId)) return undefined;
    const { currentId, ...reference } = row;
    return { ...reference, current: currentId === row.revisionId, needsReview: this.requiresReview(row.recordId, row.revisionId) };
  }
  erasedRecords() { return (this.statements.prepare(`SELECT record_id AS id FROM knowledge_erasure ${this.syncAvailable() ? 'UNION SELECT record_id FROM knowledge_sync_tombstone' : ''}`).all() as { id: string }[]).map(row => row.id); }
  input(commandId: string): InputKnowledge | undefined {
    return this.db.transaction(() => {
      const row = this.statements.prepare(`SELECT r.record_id AS recordId,r.revision_id AS revisionId,h.value FROM input_command c
        JOIN knowledge_revision r ON r.revision_id=c.source_revision_id LEFT JOIN input_handling h USING(command_id) WHERE c.command_id=?`).get(commandId) as { recordId: string; revisionId: string; value: string | null } | undefined;
      if (!row) return undefined;
      const source = this.inspect(row.recordId, row.revisionId); if (!source) return undefined;
      const handling = row.value ? JSON.parse(row.value) as { status: string; knowledgeIds?: string[]; error?: string } : undefined;
      const interpretations = (handling?.knowledgeIds ?? []).map(id => this.inspect(id)).filter((item): item is KnowledgeRevision => Boolean(item));
      const references = [...new Map(interpretations.flatMap(record => record.links).map(link => this.inspect(link.recordId, link.revisionId))
        .filter((item): item is KnowledgeRevision => Boolean(item)).map(record => [record.revisionId, { recordId: record.recordId, revisionId: record.revisionId, kind: record.kind, label: knowledgeLabel(record.content) }])).values()];
      return { source, interpretations, references,
        handling: handling?.status ?? 'captured', ...(handling?.error ? { error: handling.error } : {}) };
    })();
  }
  inspect(recordId: string, revisionId?: string): KnowledgeRevision | undefined {
    const row = this.statements.prepare(`SELECT k.kind,k.current_revision_id AS currentId,r.record_id AS recordId,r.revision_id AS revisionId,
      r.revision_number AS number,r.base_revision_id AS baseRevisionId,r.change_sequence AS changeSequence,r.origin_kind AS origin,
      r.recorded_at AS recordedAt,r.valid_from AS validFrom,r.valid_until AS validUntil,r.status,p.inline_text AS body,r.attributes_json AS attributes
      FROM knowledge_record k JOIN knowledge_revision r ON r.record_id=k.record_id JOIN payload p ON p.payload_id=r.content_payload_id
      WHERE k.record_id=? AND r.revision_id=coalesce(?,k.current_revision_id) AND k.deleted_at IS NULL AND p.deleted_at IS NULL`).get(recordId, revisionId ?? null) as
      Omit<KnowledgeRevision, 'content' | 'links' | 'current' | 'needsReview'> & { currentId: string; body: string; attributes: string } | undefined;
    if (!row) return undefined;
    // Inspect only this revision's dependencies. Scanning every inaccessible
    // revision here made indexing N independent sources repeat a corpus scan N times.
    if (!this.accessible(row.revisionId)) return undefined;
    const { currentId, body, attributes, ...record } = row;
    const links = this.statements.prepare(`SELECT target_record_id AS recordId,target_revision_id AS revisionId,role,
      span_start AS start,span_end AS end,span_quote AS quote FROM knowledge_link WHERE owner_revision_id=? ORDER BY ordinal`).all(row.revisionId) as
      { recordId: string; revisionId: string | null; role: KnowledgeLink['role']; start: number | null; end: number | null; quote: string | null }[];
    return { ...record, current: currentId === row.revisionId,
      content: row.kind === 'source' ? { ...JSON.parse(attributes), kind: 'source', text: body, origin: row.origin } : JSON.parse(body),
      links: links.map(link => ({ recordId: link.recordId, ...(link.revisionId ? { revisionId: link.revisionId } : {}), role: link.role,
        ...(link.start !== null ? { span: { start: link.start, end: link.end!, quote: link.quote! } } : {}) })),
      // Intake processing does not make an original source stale or grant it authority.
      needsReview: this.requiresReview(row.recordId, row.revisionId) };
  }
  history(recordId: string) {
    return (this.statements.prepare('SELECT revision_id AS id FROM knowledge_revision WHERE record_id=? ORDER BY revision_number').all(recordId) as { id: string }[])
      .map(row => this.inspect(recordId, row.id)).filter((row): row is KnowledgeRevision => row !== undefined);
  }
  historyPage(recordId: string, before = 0, limit = 20) {
    if (!Number.isSafeInteger(before) || before < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid('Invalid history page.');
    return this.db.transaction(() => {
      const rows = this.statements.prepare(`SELECT r.revision_id AS id,r.revision_number AS number FROM knowledge_revision r
        JOIN knowledge_record k USING(record_id) WHERE r.record_id=? AND k.deleted_at IS NULL
        AND (?=0 OR r.revision_number<?) AND r.revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        ORDER BY r.revision_number DESC LIMIT ?`).all(recordId, before, before, limit + 1) as { id: string; number: number }[];
      return { revisions: rows.slice(0, limit).map(row => this.inspect(recordId, row.id)).filter((row): row is KnowledgeRevision => Boolean(row)),
        nextCursor: rows.length > limit ? rows[limit - 1]!.number : null };
    })();
  }
  recordProcessing(recordId: string, generation?: string): import('../../../../packages/protocol/src/knowledge.ts').KnowledgeProcessing | undefined {
    return this.db.transaction(() => {
      const record = this.inspect(recordId); if (!record) return undefined;
      const handled = this.statements.prepare(`SELECT h.value FROM input_command c JOIN input_handling h USING(command_id) WHERE c.source_revision_id=?`).get(record.revisionId) as { value: string } | undefined;
      const input = handled ? JSON.parse(handled.value) as { status: string; error?: string } : null;
      const reviews = this.statements.prepare(`SELECT reason,state,error FROM knowledge_review WHERE record_id=? AND revision_id=? AND state<>'complete' ORDER BY cause_sequence DESC`).all(recordId, record.revisionId) as { reason: string; state: string; error: string | null }[];
      const projection = generation ? this.statements.prepare('SELECT error FROM knowledge_segment_projection WHERE generation=? AND revision_id=?').get(generation, record.revisionId) as { error: string | null } | undefined : undefined;
      const counts = generation ? this.statements.prepare('SELECT count(*) AS segments,count(vector) AS indexed FROM knowledge_segment WHERE generation=? AND revision_id=?').get(generation, record.revisionId) as { segments: number; indexed: number } : { segments: 0, indexed: 0 };
      const failures = generation ? this.statements.prepare(`SELECT DISTINCT error FROM knowledge_embedding_batch b WHERE generation=? AND state='failed' AND error IS NOT NULL
        AND EXISTS (SELECT 1 FROM json_each(b.items) item WHERE json_extract(item.value,'$.revisionId')=?)`).all(generation, record.revisionId) as { error: string }[] : [];
      return { revisionId: record.revisionId, input: input ? { status: input.status, ...(input.error ? { error: input.error } : {}) } : null, reviews, usage: knowledgeUsage(this.db,recordId),
        search: { lexical: Boolean(this.statements.prepare('SELECT 1 FROM knowledge_search_record WHERE revision_id=?').get(record.revisionId)), generation: generation ?? null,
          projected: Boolean(projection), ...counts, errors: [...new Set([...(projection?.error ? [projection.error] : []), ...failures.map(row => row.error)])] } };
    })();
  }
  neighborhood(recordId: string, revisionId?: string, after = 0, limit = 6): KnowledgeNeighborhood | undefined {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 40) invalid('Invalid connection page.');
    return this.db.transaction(() => {
      const focus = this.inspect(recordId, revisionId); if (!focus) return undefined;
      const rows = this.statements.prepare(`SELECT l.rowid AS id,l.owner_revision_id AS ownerRevision,r.record_id AS ownerRecord,
        l.target_record_id AS targetRecord,coalesce(l.target_revision_id,k.current_revision_id) AS targetRevision,l.role
        FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.owner_revision_id
        JOIN knowledge_record owner ON owner.record_id=r.record_id JOIN knowledge_record k ON k.record_id=l.target_record_id
        WHERE l.rowid>? AND (l.owner_revision_id=? OR l.target_record_id=? AND coalesce(l.target_revision_id,k.current_revision_id)=? AND owner.current_revision_id=l.owner_revision_id)
        AND owner.deleted_at IS NULL AND k.deleted_at IS NULL
        AND l.owner_revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        AND coalesce(l.target_revision_id,k.current_revision_id) NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        ORDER BY l.rowid LIMIT ?`).all(after, focus.revisionId, recordId, focus.revisionId, limit + 1) as
        { id: number; ownerRevision: string; ownerRecord: string; targetRevision: string; targetRecord: string; role: KnowledgeLink['role'] }[];
      const page = rows.slice(0, limit), nodes = new Map<string, KnowledgeRevision>([[focus.revisionId, focus]]);
      for (const edge of page) for (const ref of [{ id: edge.ownerRecord, revision: edge.ownerRevision }, { id: edge.targetRecord, revision: edge.targetRevision }]) {
        const record = this.inspect(ref.id, ref.revision); if (record) nodes.set(record.revisionId, record);
      }
      return { focus, nodes: [...nodes.values()].map(record => ({ recordId: record.recordId, revisionId: record.revisionId, kind: record.kind,
        label: knowledgeLabel(record.content), current: record.current, needsReview: record.needsReview })),
        edges: page.filter(edge => nodes.has(edge.ownerRevision) && nodes.has(edge.targetRevision)).map(edge => ({ id: edge.id, from: edge.ownerRevision, to: edge.targetRevision, role: edge.role })),
        nextCursor: rows.length > limit ? page.at(-1)!.id : null };
    })();
  }
  browse(after = 0, limit = 40, query = '', kind = '') {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid('Invalid knowledge page.');
    if (typeof query !== 'string' || query.length > 500 || !['', 'source', 'statement', 'relationship', 'experience', 'asset', 'group'].includes(kind)) invalid('Invalid knowledge filter.');
    return this.db.transaction(() => {
      const rows = this.statements.prepare(`SELECT k.rowid AS cursor,k.record_id AS id,r.recorded_at AS savedAt FROM knowledge_record k
        JOIN knowledge_revision r ON r.revision_id=k.current_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
        WHERE k.deleted_at IS NULL AND k.current_revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        AND (?='' OR k.kind=?) AND (?='' OR instr(lower(CASE WHEN k.kind='source' THEN p.inline_text ELSE coalesce(json_extract(p.inline_text,'$.text'),json_extract(p.inline_text,'$.description'),json_extract(p.inline_text,'$.summary'),json_extract(p.inline_text,'$.name') || ' ' || json_extract(p.inline_text,'$.purpose'),'') END),lower(?))>0)
        AND (r.recorded_at < ? OR (r.recorded_at = ? AND k.rowid < ?)) ORDER BY r.recorded_at DESC,k.rowid DESC LIMIT ?`).all(kind, kind, query.trim(), query.trim(), after === 0 ? "9999-12-31T23:59:59.999Z" : (this.statements.prepare("SELECT r.recorded_at AS savedAt FROM knowledge_record k JOIN knowledge_revision r ON r.revision_id=k.current_revision_id WHERE k.rowid=?").get(after) as { savedAt: string } | undefined)?.savedAt ?? "", after === 0 ? "9999-12-31T23:59:59.999Z" : (this.statements.prepare("SELECT r.recorded_at AS savedAt FROM knowledge_record k JOIN knowledge_revision r ON r.revision_id=k.current_revision_id WHERE k.rowid=?").get(after) as { savedAt: string } | undefined)?.savedAt ?? "", after || Number.MAX_SAFE_INTEGER, limit + 1) as { cursor: number; id: string; savedAt: string }[];
      const page = rows.slice(0, limit);
      return { records: page.map(row => this.inspect(row.id)!), nextCursor: rows.length > limit ? page.at(-1)!.cursor : null };
    })();
  }
  private payload(body: string, mediaType = 'application/json') {
    const id = randomUUID();
    this.statements.prepare('INSERT INTO payload VALUES(?,?,?,NULL,?,?,NULL)').run(id, mediaType, body, hash(body), Buffer.byteLength(body)); return id;
  }
  private change(causeId: string) {
    return Number(this.statements.prepare('INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES(?,?,?)').run(randomUUID(), causeId, new Date().toISOString()).lastInsertRowid);
  }
  private publish(sequence: number, recordId: string, revisionId: string, review: boolean, interrupt = true) {
    this.statements.prepare('INSERT INTO knowledge_change_record VALUES(?,?,?)').run(sequence, recordId, revisionId);
    if (review) this.statements.prepare("INSERT INTO knowledge_review(cause_sequence,record_id,revision_id,reason) VALUES(?,?,?,'new-material')").run(sequence, recordId, revisionId);
    if (interrupt) this.statements.prepare(`INSERT OR IGNORE INTO knowledge_delivery(task_id,change_sequence) SELECT task_id,? FROM task WHERE status NOT IN ('completed','failed','stopped')`).run(sequence);
    this.statements.prepare(`WITH RECURSIVE affected(revision_id) AS (
      SELECT l.owner_revision_id FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.owner_revision_id
        WHERE l.target_record_id=? AND l.role IN ('derived_from','supports','challenges','qualifies','supersedes')
        AND (l.target_revision_id<>? OR l.target_revision_id IS NULL AND r.change_sequence<?)
      UNION SELECT ? WHERE EXISTS (
        SELECT 1 FROM knowledge_link l JOIN knowledge_record k ON k.record_id=l.target_record_id
        WHERE l.owner_revision_id=? AND l.role IN ('derived_from','supports','challenges','qualifies','supersedes') AND
          (l.target_revision_id<>k.current_revision_id OR k.deleted_at IS NOT NULL OR EXISTS (
            SELECT 1 FROM knowledge_review v WHERE v.revision_id=coalesce(l.target_revision_id,k.current_revision_id)
              AND v.reason='evidence-changed' AND v.state<>'complete'))
      )
      UNION SELECT l.owner_revision_id FROM affected a JOIN knowledge_revision r ON r.revision_id=a.revision_id
        JOIN knowledge_link l ON l.target_revision_id=a.revision_id OR l.target_revision_id IS NULL AND l.target_record_id=r.record_id
        WHERE l.role IN ('derived_from','supports','challenges','qualifies','supersedes')
    ) INSERT OR IGNORE INTO knowledge_review(cause_sequence,record_id,revision_id,reason)
      SELECT ?,k.record_id,k.current_revision_id,'evidence-changed' FROM affected a
      CROSS JOIN knowledge_revision r ON r.revision_id=a.revision_id
      CROSS JOIN knowledge_record k ON k.record_id=r.record_id AND k.current_revision_id=a.revision_id
      WHERE k.deleted_at IS NULL`).run(recordId, revisionId, sequence, revisionId, revisionId, sequence);
  }
  graphSearch(query = '', after = 0, kind = '', limit = 20): import('../../../../packages/protocol/src/knowledge.ts').KnowledgeGraphPage {
    if (typeof query !== 'string' || query.length > 500 || !Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 40 ||
      !['', 'source', 'statement', 'relationship', 'experience', 'asset', 'group'].includes(kind)) invalid('Invalid connected memory search.');
    const tokens = [...new Set(query.match(/[\p{L}\p{N}\p{M}_]+/gu) ?? [])], expression = tokens.map(token => `"${token.replaceAll('"', '""')}"`).join(' AND ');
    return this.db.transaction(() => {
      const rows = this.statements.prepare(`SELECT k.rowid AS cursor,k.record_id AS id FROM knowledge_record k WHERE k.deleted_at IS NULL
        AND (@kind='' OR k.kind=@kind) AND (@after=0 OR k.rowid<@after) AND k.current_revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        AND EXISTS(SELECT 1 FROM knowledge_link l JOIN knowledge_record owner ON owner.current_revision_id=l.owner_revision_id
          JOIN knowledge_record target ON target.record_id=l.target_record_id WHERE owner.deleted_at IS NULL AND target.deleted_at IS NULL
          AND (l.owner_revision_id=k.current_revision_id OR l.target_record_id=k.record_id))
        ${expression ? 'AND k.current_revision_id IN (SELECT revision_id FROM knowledge_fts WHERE knowledge_fts MATCH @expression)' : ''}
        ORDER BY k.rowid DESC LIMIT @limit`).all({ kind, after, ...(expression ? { expression } : {}), limit: limit + 1 }) as { cursor: number; id: string }[];
      const page = rows.slice(0, limit);
      return { records: page.map(row => this.inspect(row.id)).filter((record): record is KnowledgeRevision => Boolean(record))
        .map(record => ({ recordId: record.recordId, revisionId: record.revisionId, kind: record.kind, status: record.status, needsReview: record.needsReview, label: knowledgeLabel(record.content) })),
        nextCursor: rows.length > limit ? page.at(-1)!.cursor : null };
    })();
  }
  ability(recordId: string, after = 0, limit = 12): import('../../../../packages/protocol/src/knowledge.ts').KnowledgeAbility | undefined {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 40) invalid('Invalid ability evidence page.');
    return this.db.transaction(() => {
      const group = this.inspect(recordId); if (!group || group.kind !== 'group') return undefined;
      const rows = this.statements.prepare(`SELECT l.rowid AS cursor,
        CASE WHEN l.owner_revision_id=@focus THEN l.target_record_id ELSE owner.record_id END AS id,
        CASE WHEN l.owner_revision_id=@focus THEN coalesce(l.target_revision_id,k.current_revision_id) ELSE l.owner_revision_id END AS revision,l.role
        FROM knowledge_link l JOIN knowledge_record k ON k.record_id=l.target_record_id JOIN knowledge_record owner ON owner.current_revision_id=l.owner_revision_id
        WHERE (l.owner_revision_id=@focus OR l.target_record_id=@recordId AND coalesce(l.target_revision_id,k.current_revision_id)=@focus)
        AND l.rowid>@after AND k.deleted_at IS NULL AND owner.deleted_at IS NULL
        AND coalesce(l.target_revision_id,k.current_revision_id) NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        AND l.owner_revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
        ORDER BY l.rowid LIMIT @limit`).all({ focus: group.revisionId, recordId, after, limit: limit + 1 }) as { cursor: number; id: string; revision: string | null; role: KnowledgeLink['role'] }[];
      const summarize = (record: KnowledgeRevision) => ({ recordId: record.recordId, revisionId: record.revisionId, kind: record.kind, status: record.status, needsReview: record.needsReview, label: knowledgeLabel(record.content) });
      const evidence = rows.slice(0, limit).flatMap(row => {
        const record = this.inspect(row.id, row.revision ?? undefined); if (!record) return [];
        // An immutable recorded outcome remains distinct from a task's later state or a model's success label.
        const outcomeSources = record.content.kind === 'experience' ? record.links.filter(link => link.role === 'outcome').map(link => this.inspect(link.recordId, link.revisionId)) : [];
        const observed = outcomeSources.find(source => source?.content.kind === 'source' && source.content.origin === 'observation' && source.content.external?.namespace === 'ada/task-outcome');
        let outcome: { status: string; summary: string; origin: string } | null = null;
        if (observed?.content.kind === 'source') { try { const value = JSON.parse(observed.content.text) as { recordedStatus?: unknown; goal?: unknown };
          if (typeof value.recordedStatus === 'string') outcome = { status: value.recordedStatus, summary: typeof value.goal === 'string' ? value.goal.slice(0, 1000) : '', origin: 'Recorded task outcome' };
        } catch { /* Plain outcome evidence remains available through its record. */ } }
        return [{ record: summarize(record), role: row.role, attribution: record.content.kind === 'experience' ? record.content.attribution : null, outcome }];
      });
      const overlaps = this.statements.prepare(`SELECT DISTINCT k.record_id AS id FROM knowledge_link own JOIN knowledge_link shared ON shared.target_record_id=own.target_record_id
        JOIN knowledge_record k ON k.current_revision_id=shared.owner_revision_id WHERE own.owner_revision_id=? AND own.role='member'
        AND shared.role='member' AND k.kind='group' AND k.record_id<>? AND k.deleted_at IS NULL
        AND k.current_revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible) ORDER BY k.record_id LIMIT 12`).all(group.revisionId, recordId) as { id: string }[];
      return { group, evidence, overlappingGroups: overlaps.map(row => this.inspect(row.id)).filter((record): record is KnowledgeRevision => Boolean(record)).map(summarize),
        nextCursor: rows.length > limit ? rows[limit - 1]!.cursor : null,
        qualification: 'Linked outcomes and feedback describe experience in their recorded context. Shared members and repeated summaries do not establish competence or transfer to another task.' };
    })();
  }
  inspectPassage(recordId: string, revisionId?: string, start?: number, end?: number) {
    const record = this.inspect(recordId, revisionId); if (!record) return undefined;
    if (record.content.kind !== 'source' && record.content.kind !== 'statement') return record;
    const text = record.content.text;
    if (record.content.kind === 'statement' && start === undefined && end === undefined && text.length <= 12_000) return record;
    if (start === undefined) start = 0;
    let through = end === undefined ? Math.min(text.length, start + 12_000) : Math.min(text.length, end);
    if (end === undefined && through > 0 && through < text.length && /[\uDC00-\uDFFF]/.test(text[through]!) && /[\uD800-\uDBFF]/.test(text[through - 1]!)) through--;
    if (!Number.isSafeInteger(start) || end !== undefined && !Number.isSafeInteger(end) || !Number.isSafeInteger(through) || start < 0 || through < start || through > text.length || through - start > 64_000 ||
      [start, through].some(position => position > 0 && position < text.length && /[\uDC00-\uDFFF]/.test(text[position]!) && /[\uD800-\uDBFF]/.test(text[position - 1]!))) invalid(`Invalid ${record.content.kind === 'source' ? 'source' : 'record'} passage offsets. This ${record.content.kind === 'source' ? 'source' : 'record'} has ${text.length} UTF-16 units. Use 0 <= start <= ${text.length} and start <= end, at most 64000 available units per read, and do not split a surrogate pair. An end beyond the text is clamped to its length. Omit end to read the next available passage.`);
    let contextEnd = Math.min(text.length, 512);
    if (contextEnd < text.length && /[\uDC00-\uDFFF]/.test(text[contextEnd]!) && /[\uD800-\uDBFF]/.test(text[contextEnd - 1]!)) contextEnd--;
    return { ...record, content: { ...record.content, text: '' },
      ...(record.content.kind === 'source' ? { sourceTextOmitted: true } : { textOmitted: true, textHash: hash(text),
        textContext: { recordId, revisionId: record.revisionId, start: 0, end: contextEnd, text: text.slice(0, contextEnd),
          totalLength: text.length, complete: contextEnd === text.length, offsetUnit: 'utf16' as const },
        qualification: 'This is text from a derived record. Its recorded origin, scope, uncertainty and links still apply. The opening context is an excerpt from the same revision; inspect linked originals for source evidence.' }),
      passages: [{ recordId, revisionId: record.revisionId, start, end: through, text: text.slice(start, through), totalLength: text.length,
        complete: start === 0 && through === text.length, offsetUnit: 'utf16' as const }], nextOffset: through < text.length ? through : null };
  }
  publishTransfer(sequence: number, recordId: string, revisionId: string) { this.publish(sequence, recordId, revisionId, false); }
  importLinks(revisionId: string, content: KnowledgeRevision['content'], links: KnowledgeLink[]) {
    this.links(revisionId, links);
    if (content.kind !== 'source') this.meaning(content, links, revisionId);
    if (this.statements.prepare(`WITH RECURSIVE ancestors(id) AS (
      SELECT target_revision_id FROM knowledge_link WHERE owner_revision_id=? AND role='derived_from'
      UNION SELECT l.target_revision_id FROM knowledge_link l JOIN ancestors a ON l.owner_revision_id=a.id WHERE l.role='derived_from'
    ) SELECT 1 FROM ancestors WHERE id=?`).get(revisionId, revisionId)) invalid('Derived evidence cannot be circular.');
  }
  private receipt(id: string, request: unknown, apply: () => KnowledgeRevision[]): KnowledgeRevision[] {
    if (!validId(id)) invalid('Invalid knowledge command identity.');
    const fingerprint = hash(canonical(request));
    return this.db.transaction(() => {
      const prior = this.statements.prepare('SELECT fingerprint,result FROM knowledge_command WHERE command_id=?').get(id) as { fingerprint: string; result: string } | undefined;
      if (prior) {
        if (prior.fingerprint !== fingerprint) conflict('That knowledge command has different content.');
        return (JSON.parse(prior.result) as { recordId: string; revisionId: string }[]).map(ref => this.inspect(ref.recordId, ref.revisionId) ?? conflict('The recorded knowledge was deleted.'));
      }
      const result = apply(); this.statements.prepare('INSERT INTO knowledge_command VALUES(?,?,?)').run(id, fingerprint, JSON.stringify(result.map(({ recordId, revisionId }) => ({ recordId, revisionId })))); return result;
    })();
  }
  /** A restore adds revisions and review obligations without rewriting execution history. */
  restore(id: string, revisions: KnowledgeRevision[], withdrawn: string[]) {
    return this.db.transaction(() => {
      if (!revisions.length && !withdrawn.length) return;
      const sequence = this.change(id), now = new Date().toISOString();
      const restored: { recordId: string; revisionId: string; old: KnowledgeRevision }[] = [];
      for (const old of revisions) {
        if (old.kind === 'source' || old.content.kind === 'source') invalid('Original input is retained across restore.');
        if (this.statements.prepare('SELECT 1 FROM knowledge_erasure WHERE record_id=?').get(old.recordId)) conflict('Deleted memory cannot be restored.');
        validateKnowledge(old.content, old.links);
        const current = (this.statements.prepare('SELECT current_revision_id AS id FROM knowledge_record WHERE record_id=?').get(old.recordId) as { id: string } | undefined) ?? conflict('Checkpoint history is missing from the current store.');
        const number = (this.statements.prepare('SELECT max(revision_number)+1 AS n FROM knowledge_revision WHERE record_id=?').get(old.recordId) as { n: number }).n;
        const revisionId = randomUUID();
        this.statements.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,base_revision_id,change_sequence,content_payload_id,origin_kind,status,recorded_at,valid_from,valid_until)
          VALUES(?,?,?,?,?,?,'inference',?,?,?,?)`).run(revisionId, old.recordId, number, current.id, sequence, this.payload(JSON.stringify(old.content)), old.status ?? 'current', now, old.validFrom, old.validUntil);
        this.statements.prepare('UPDATE knowledge_record SET current_revision_id=?,deleted_at=NULL WHERE record_id=?').run(revisionId, old.recordId);
        restored.push({ recordId: old.recordId, revisionId, old });
      }
      for (const item of restored) {
        this.links(item.revisionId, item.old.links);
        this.meaning(item.old.content as KnowledgeContent, item.old.links, item.revisionId);
      }
      for (const recordId of withdrawn) {
        const row = this.statements.prepare('SELECT current_revision_id AS id FROM knowledge_record WHERE record_id=?').get(recordId) as { id: string };
        this.statements.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(now, recordId);
        this.publish(sequence, recordId, row.id, false);
      }
      for (const item of restored) this.publish(sequence, item.recordId, item.revisionId, false);
    })();
  }
  ownerSource(command: InputCommand) {
    const source = this.capture({ id: command.commandId, causeId: command.commandId, source: { kind: 'source', origin: 'owner', text: command.content, ...(command.attachments?.length ? { attachments: command.attachments } : {}) } });
    if (command.attachments?.length) this.commit({ id: randomUUID(), causeId: command.commandId, changes: command.attachments.map(item => ({
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', name: item.name, mediaType: item.mediaType, hash: item.hash, bytes: item.bytes, purpose: 'Attached to an owner message.' },
      links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }],
    })) });
    return source;
  }
  sourceIdentity(namespace: string, id: string) {
    if (typeof namespace !== 'string' || !namespace.length || namespace.length > 256 || typeof id !== 'string' || !id.length || id.length > 4096) invalid('Invalid source identity.');
    const identity = this.statements.prepare('SELECT record_id AS id FROM source_identity WHERE namespace=? AND external_id=?').get(namespace, id) as { id: string } | undefined;
    return identity ? this.inspect(identity.id) : undefined;
  }
  retainWebDocument(taskId: string, document: SourceDocument, asset: WebOriginal) {
    return retainWebDocument(this.db, this, taskId, document, asset);
  }
  capture(request: SourceCapture, options: { passiveNewImport?: boolean } = {}) {
    const source = request.source;
    validateSource(source);
    if (!validId(request.causeId)) invalid('Invalid source cause identity.');
    return this.receipt(request.id, request, () => {
      if (source.external && this.statements.prepare('SELECT 1 FROM erased_source_identity WHERE namespace_hash=? AND external_id_hash=? UNION SELECT 1 FROM knowledge_sync_erased_identity WHERE namespace_hash=? AND external_id_hash=?').get(hash(source.external.namespace), hash(source.external.id), hash(source.external.namespace), hash(source.external.id))) conflict('That source identity was deleted.');
      const identity = source.external ? this.statements.prepare('SELECT record_id AS id FROM source_identity WHERE namespace=? AND external_id=?').get(source.external.namespace, source.external.id) as { id: string } | undefined : undefined;
      const previous = identity ? this.inspect(identity.id) : undefined;
      if (identity && !previous) conflict('That source identity is no longer available.');
      if (previous?.origin !== undefined && previous.origin !== source.origin) invalid('A source cannot change its origin.');
      if (previous && canonical(previous.content) === canonical(source)) return [previous];
      if (previous && previous.revisionId !== request.baseRevisionId) conflict('The source changed. Reconsider the revision.');
      if (previous && this.statements.prepare('SELECT 1 FROM knowledge_sync_conflict WHERE record_id=?').get(previous.recordId)) conflict('Resolve the conflicting source versions in Devices first.');
      if (!previous && request.baseRevisionId) conflict('There is no source revision to replace.');
      const recordId = previous?.recordId ?? randomUUID(), revisionId = randomUUID(), sequence = this.change(request.causeId), now = new Date().toISOString();
      const { text, kind, origin, ...metadata } = source;
      if (!previous) this.statements.prepare("INSERT INTO knowledge_record VALUES(?,'source',?,NULL)").run(recordId, revisionId);
      this.statements.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,base_revision_id,change_sequence,content_payload_id,origin_kind,status,recorded_at,attributes_json)
        VALUES(?,?,?,?,?,?,?,'current',?,?)`).run(revisionId, recordId, (this.statements.prepare('SELECT coalesce(max(revision_number),0)+1 AS n FROM knowledge_revision WHERE record_id=?').get(recordId) as { n: number }).n, previous?.revisionId ?? null, sequence, this.payload(text, 'text/plain'), origin, now, JSON.stringify(metadata));
      this.statements.prepare('UPDATE knowledge_record SET current_revision_id=? WHERE record_id=?').run(revisionId, recordId);
      if (source.external && !identity) this.statements.prepare('INSERT INTO source_identity VALUES(?,?,?)').run(source.external.namespace, source.external.id, recordId);
      // Fresh observations and journaled raw imports are passive evidence.
      // Retain them without cancelling every parallel activation. Revisions,
      // owner requests, ordinary imports and interpretations still need review.
      this.publish(sequence, recordId, revisionId, source.origin !== 'owner',
        Boolean(previous) || !(passiveArtifactSource(source) || options.passiveNewImport && source.origin === 'import'));
      return [this.inspect(recordId)!];
    })[0]!;
  }
  commit(batch: KnowledgeBatch, reviews: KnowledgeReviewDecision[] = []): KnowledgeRevision[] {
    if (!batch || !validId(batch.causeId) || !Array.isArray(batch.changes) || !batch.changes.length && !reviews.length || batch.changes.length > 100) invalid('Invalid knowledge revision batch.');
    return this.receipt(batch.id, reviews.length ? { ...batch, reviews } : batch, () => {
      const reviewed = new Set<string>();
      for (const review of reviews) {
        const key = `${review.causeSequence}:${review.recordId}:${review.reason}`;
        if (reviewed.has(key) || !review.rationale?.trim()) invalid('A review needs one reasoned decision.');
        reviewed.add(key);
        const pending = this.statements.prepare("SELECT 1 FROM knowledge_review WHERE cause_sequence=? AND record_id=? AND revision_id=? AND reason=? AND state<>'complete'")
          .get(review.causeSequence, review.recordId, review.revisionId, review.reason);
        if (!pending || this.inspect(review.recordId)?.revisionId !== review.revisionId) conflict('The processing review changed. Inspect the current queue.');
        if (review.reason === 'evidence-changed' && !batch.changes.some(change => change.recordId === review.recordId)) invalid('Changed evidence needs a revised interpretation, not an acknowledgment.');
      }
      const identities = new Set<string>();
      for (const change of batch.changes) {
        if (!validId(change.recordId) || !validId(change.revisionId) || change.baseRevisionId !== null && !validId(change.baseRevisionId) || identities.has(change.recordId)) invalid('Invalid knowledge revision identity.');
        identities.add(change.recordId); validateKnowledge(change.content, change.links);
        if (change.status !== undefined && !['current', 'superseded'].includes(change.status)) invalid('Invalid interpretation status.');
        const before = this.inspect(change.recordId);
        if (before ? before.revisionId !== change.baseRevisionId : change.baseRevisionId !== null) conflict('Knowledge changed. Reconsider against its current revision.');
        if (this.statements.prepare('SELECT 1 FROM knowledge_sync_conflict WHERE record_id=?').get(change.recordId)) conflict('Resolve the conflicting memory versions in Devices before revising this record.');
        if (before && before.kind !== change.content.kind) invalid('A record cannot change its kind.');
        for (const date of [change.validFrom, change.validUntil]) if (date !== undefined && !Number.isFinite(Date.parse(date))) invalid('Invalid knowledge validity time.');
        if (change.validFrom && change.validUntil && Date.parse(change.validFrom) > Date.parse(change.validUntil)) invalid('Invalid knowledge validity interval.');
      }
      const sequence = batch.changes.length ? this.change(batch.causeId) : 0, now = new Date().toISOString();
      const replaced = new Set(batch.changes.map(change => change.recordId)), signatures = new Set<string>();
      const relationshipSignature = (record: Pick<KnowledgeRevision, 'content' | 'links'> & { validFrom?: string | null; validUntil?: string | null }) => {
        if (record.content.kind !== 'relationship') return '';
        const normalize = (text: string) => text.trim().replace(/\s+/gu, ' ').toLowerCase();
        return canonical({ content: { ...record.content, relation: normalize(record.content.relation), description: normalize(record.content.description) },
          participants: record.links.filter(link => ['participant', 'qualifies', 'challenges'].includes(link.role)).map(link => canonical(link)).sort(),
          validFrom: record.validFrom ? new Date(record.validFrom).toISOString() : null,
          validUntil: record.validUntil ? new Date(record.validUntil).toISOString() : null });
      };
      for (const change of batch.changes) {
        if (change.content.kind !== 'relationship' || change.status === 'superseded' || change.baseRevisionId !== null) continue;
        const signature = relationshipSignature(change), participant = change.links.find(link => link.role === 'participant');
        if (signatures.has(signature)) conflict('This batch repeats the same relationship. Keep one interpretation with its evidence.');
        signatures.add(signature);
        const existing = participant ? this.statements.prepare(`SELECT DISTINCT k.record_id AS id FROM knowledge_link l
          JOIN knowledge_record k ON k.current_revision_id=l.owner_revision_id JOIN knowledge_revision r ON r.revision_id=k.current_revision_id
          WHERE l.target_record_id=? AND l.role='participant' AND k.kind='relationship' AND k.deleted_at IS NULL AND r.status<>'superseded'`)
          .all(participant.recordId) as { id: string }[] : [];
        for (const { id } of existing) if (!replaced.has(id) && relationshipSignature(this.inspect(id)!) === signature)
          conflict(`Relationship ${id} already records this meaning and scope. Inspect and revise it to retain new evidence, or consolidate paraphrases after comparing their meanings.`);
      }
      for (const change of batch.changes) {
        const previous = this.inspect(change.recordId);
        if (!previous) this.statements.prepare('INSERT INTO knowledge_record VALUES(?,?,?,NULL)').run(change.recordId, change.content.kind, change.revisionId);
        this.statements.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,base_revision_id,change_sequence,content_payload_id,origin_kind,status,recorded_at,valid_from,valid_until)
          VALUES(?,?,?,?,?,?,'inference',?,?,?,?)`).run(change.revisionId, change.recordId, (this.statements.prepare('SELECT coalesce(max(revision_number),0)+1 AS n FROM knowledge_revision WHERE record_id=?').get(change.recordId) as { n: number }).n, change.baseRevisionId, sequence, this.payload(JSON.stringify(change.content)), change.status ?? 'current', now,
            change.validFrom ? new Date(change.validFrom).toISOString() : null, change.validUntil ? new Date(change.validUntil).toISOString() : null);
        this.statements.prepare('UPDATE knowledge_record SET current_revision_id=? WHERE record_id=?').run(change.revisionId, change.recordId);
      }
      for (const change of batch.changes) {
        this.links(change.revisionId, change.links);
        this.meaning(change.content, change.links, change.revisionId);
      }
      for (const change of batch.changes) {
        if (this.statements.prepare(`WITH RECURSIVE ancestors(id) AS (
          SELECT target_revision_id FROM knowledge_link WHERE owner_revision_id=? AND role='derived_from'
          UNION SELECT l.target_revision_id FROM knowledge_link l JOIN ancestors a ON l.owner_revision_id=a.id WHERE l.role='derived_from'
        ) SELECT 1 FROM ancestors WHERE id=?`).get(change.revisionId, change.revisionId)) invalid('Derived evidence cannot be circular.');
        // New raw observations stay discoverable without making every parallel
        // task review another tool's bytes. Corrections and interpretations still invalidate it.
        const passiveAsset = change.baseRevisionId === null && change.content.kind === 'asset' &&
          change.links.length > 0 && change.links.every(link => {
            const source = link.role === 'derived_from' && this.inspect(link.recordId, link.revisionId);
            return source && source.content.kind === 'source' && (source.content.origin === 'observation' ||
              change.content.kind === 'asset' && change.content.mediaType.startsWith('image/') && passiveArtifactSource(source.content));
          });
        this.publish(sequence, change.recordId, change.revisionId, false, !passiveAsset);
      }
      // The command receipt is inserted by receipt() after this callback. Its deferred
      // foreign key lets review decisions and that receipt commit together.
      for (const review of reviews) {
        const current = this.inspect(review.recordId)!;
        if (review.reason === 'evidence-changed' && current.needsReview) conflict('The revised interpretation still cites changed evidence.');
        this.statements.prepare('INSERT INTO knowledge_review_decision VALUES(?,?,?,?,?,?,?,?)')
          .run(batch.id, review.causeSequence, review.recordId, review.reason, review.revisionId, current.revisionId, review.rationale, now);
        this.statements.prepare("UPDATE knowledge_review SET state='complete',error=NULL WHERE cause_sequence=? AND record_id=? AND reason=?")
          .run(review.causeSequence, review.recordId, review.reason);
      }
      return batch.changes.map(change => this.inspect(change.recordId)!);
    });
  }
  private links(revisionId: string, links: KnowledgeLink[]) {
    const seen = new Set<string>();
    for (const [ordinal, link] of links.entries()) {
      if (exactRoles.has(link.role) && !link.revisionId) invalid('Evidence requires an exact revision.');
      const target = this.inspect(link.recordId, link.revisionId) ?? invalid('A knowledge reference does not exist or has been deleted.');
      if (link.span && (target.content.kind !== 'source' || link.span.end <= link.span.start || link.span.end > target.content.text.length || target.content.text.slice(link.span.start, link.span.end) !== link.span.quote)) invalid('Source evidence does not match the original span.');
      const identity = canonical(link); if (seen.has(identity)) invalid('Duplicate knowledge reference.'); seen.add(identity);
      this.statements.prepare('INSERT INTO knowledge_link VALUES(?,?,?,?,?,?,?,?)').run(revisionId, ordinal, link.recordId, link.revisionId ?? null, link.role, link.span?.start ?? null, link.span?.end ?? null, link.span?.quote ?? null);
    }
  }
  private meaning(content: KnowledgeContent, links: KnowledgeLink[], revisionId: string) {
    const ownerEvidence = links.some(link => link.role === 'derived_from' && link.span && this.inspect(link.recordId, link.revisionId)?.origin === 'owner');
    if ((content.kind === 'statement' && content.mode === 'instruction' || 'scope' in content && content.scope.basis === 'explicit') && !ownerEvidence) invalid('Owner authority needs exact original owner evidence.');
    if (content.kind === 'experience') {
      if (['supported', 'challenged'].includes(content.attribution) &&
        (!links.some(link => link.role === 'choice') || !links.some(link => link.role === 'feedback' || link.role === 'outcome'))) {
        invalid('Attribution must name the addressed choices and feedback or outcome evidence. Exposure alone is not support.');
      }
      const archived = this.statements.prepare("SELECT context FROM knowledge_sync_experience WHERE revision_id=? OR json_extract(context,'$.taskId')=? LIMIT 1").get(revisionId, content.taskId) as { context: string } | undefined;
      if (!this.statements.prepare('SELECT 1 FROM task WHERE task_id=?').get(content.taskId)) {
        const retained = archived ?? invalid('Experience requires an actual task.');
        const provenance = JSON.parse(retained.context) as { attempts: { id: string; outcome: string }[] };
        if (content.attempts.some(id => !provenance.attempts.some(attempt => attempt?.id === id && !['pending', 'uncertain'].includes(attempt.outcome)))) invalid('Experience requires observed attempts belonging to its original task.');
        this.statements.prepare('INSERT OR IGNORE INTO knowledge_sync_experience VALUES(?,?)').run(revisionId, retained.context);
        return;
      }
      this.statements.prepare('INSERT INTO knowledge_experience VALUES(?,?)').run(revisionId, content.taskId);
      for (const id of content.attempts) {
        if (!this.statements.prepare(`SELECT 1 FROM operation_attempt a JOIN operation o USING(operation_id) WHERE a.attempt_id=? AND o.task_id=? AND a.outcome NOT IN ('pending','uncertain')`).get(id, content.taskId)) invalid('Experience requires observed attempts belonging to its task.');
        this.statements.prepare('INSERT INTO knowledge_experience_attempt VALUES(?,?)').run(revisionId, id);
      }
      this.experienceContext(revisionId, content);
    }
    if (content.kind === 'asset') {
      const asset = this.statements.prepare('SELECT bytes FROM managed_asset WHERE hash=?').get(content.hash) as { bytes: number } | undefined;
      if (!asset || asset.bytes !== content.bytes) invalid('The asset has not been staged and verified.');
      this.statements.prepare('INSERT INTO knowledge_asset VALUES(?,?)').run(revisionId, content.hash);
    }
    if (content.kind === 'group' && content.abilityEvidence === 'observed' && !links.some(link => link.role === 'supports' && this.inspect(link.recordId, link.revisionId)?.kind === 'experience')) invalid('An observed ability needs referenced experience.');
  }
  experienceContext(revisionId: string, content: Extract<KnowledgeContent, { kind: 'experience' }>): unknown {
    if (this.syncAvailable()) {
      const saved = this.statements.prepare('SELECT context FROM knowledge_sync_experience WHERE revision_id=?').get(revisionId) as { context: string } | undefined;
      if (saved) return JSON.parse(saved.context);
    }
    const task = this.statements.prepare('SELECT goal,status,created_at AS createdAt FROM task WHERE task_id=?').get(content.taskId) as { goal: string; status: string; createdAt: string } | undefined;
    const outcome = this.statements.prepare(`SELECT p.inline_text AS body FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.target_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
      WHERE l.owner_revision_id=? AND l.role='outcome' AND p.deleted_at IS NULL AND json_valid(p.inline_text) LIMIT 1`).get(revisionId) as { body: string } | undefined;
    if (task && outcome) {
      const original = JSON.parse(outcome.body) as { taskId?: string; goal?: string; recordedStatus?: string };
      if (original.taskId === content.taskId && typeof original.goal === 'string' && typeof original.recordedStatus === 'string') { task.goal = original.goal; task.status = original.recordedStatus; }
    }
    const context = { taskId: content.taskId, task, attempts: content.attempts.map(id => this.statements.prepare(`SELECT a.attempt_id AS id,o.adapter,a.outcome,a.ended_at AS endedAt FROM operation_attempt a JOIN operation o USING(operation_id) WHERE a.attempt_id=? AND o.task_id=?`).get(id, content.taskId)) };
    if (this.syncAvailable()) this.statements.prepare('INSERT OR IGNORE INTO knowledge_sync_experience VALUES(?,?)').run(revisionId, JSON.stringify(context));
    return context;
  }
  lineage(recordId: string, revisionId?: string) {
    return this.lineageReferences(recordId, revisionId).map(ref => this.inspect(ref.recordId, ref.revisionId)!).filter(Boolean);
  }
  lineageReferences(recordId: string, revisionId?: string) {
    const record = this.reference(recordId, revisionId); if (!record) return [];
    return (this.statements.prepare(`WITH RECURSIVE evidence(id) AS (
      SELECT ? UNION SELECT l.target_revision_id FROM knowledge_link l JOIN evidence e ON l.owner_revision_id=e.id WHERE l.role='derived_from'
    ) SELECT DISTINCT r.record_id AS recordId,r.revision_id AS revisionId FROM evidence e
      CROSS JOIN knowledge_revision r ON r.revision_id=e.id
      CROSS JOIN knowledge_record k ON k.record_id=r.record_id WHERE k.kind='source' AND k.deleted_at IS NULL`).all(record.revisionId) as { recordId: string; revisionId: string }[])
      .filter(ref => Boolean(this.reference(ref.recordId, ref.revisionId)));
  }
  processing(after = 0, limit = 40) {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid('Invalid processing page.');
    return this.statements.prepare(`SELECT v.rowid AS cursor,v.cause_sequence AS causeSequence,v.record_id AS recordId,v.revision_id AS revisionId,v.reason,v.state,v.error
      FROM knowledge_review v JOIN knowledge_record k ON k.record_id=v.record_id AND k.current_revision_id=v.revision_id
      JOIN knowledge_revision r ON r.revision_id=v.revision_id
      WHERE v.state<>'complete' AND v.rowid>? AND k.deleted_at IS NULL AND r.status<>'superseded' AND v.revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
      ORDER BY v.rowid LIMIT ?`).all(after, limit);
  }
  registerAsset(asset: { hash: string; bytes: number; path: string }) {
    if (!/^[a-f0-9]{64}$/.test(asset.hash) || !Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || !asset.path) invalid('Invalid verified asset.');
    if (this.statements.prepare("SELECT 1 FROM knowledge_deletion_job d,json_each(d.plan,'$.assetHashes') a WHERE d.state='files_pending' AND a.value=?").get(asset.hash)) conflict('This asset still has pending deletion work.');
    const prior = this.statements.prepare('SELECT bytes,path FROM managed_asset WHERE hash=?').get(asset.hash) as { bytes: number; path: string } | undefined;
    if (prior && (prior.bytes !== asset.bytes || prior.path !== asset.path)) conflict('The asset identity has different bytes or storage.');
    this.statements.prepare('INSERT OR IGNORE INTO managed_asset VALUES(?,?,?,?)').run(asset.hash, asset.bytes, asset.path, new Date().toISOString());
  }
}

export type KnowledgeMethod = keyof KnowledgeStore;
export type KnowledgeRequest = { [K in KnowledgeMethod]: { method: K; args: Parameters<KnowledgeStore[K]> } }[KnowledgeMethod];
export function executeKnowledge(store: KnowledgeStore, request: KnowledgeRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
