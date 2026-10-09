import type Database from 'better-sqlite3';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeLink } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeStore } from './store.ts';
import { SqlStatements } from '../statements.ts';

export const connectionPolicy = { maximumPage: 40, previewCharacters: 140 } as const;

/** Discover exact connections without copying source bodies into every page. */
export function knowledgeConnections(db: Database.Database, knowledge: Pick<KnowledgeStore, 'reference'>,
  recordId: string, revisionId: string | undefined, after: number, limit: number) {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > connectionPolicy.maximumPage) throw new CommandError('invalid_input', 'Invalid connection page.');
  const focus = knowledge.reference(recordId, revisionId);
  if (!focus) return undefined;
  const statements = new SqlStatements(db);
  const rows = statements.prepare(`SELECT l.rowid AS id,l.owner_revision_id AS ownerRevision,r.record_id AS ownerRecord,
    l.target_record_id AS targetRecord,coalesce(l.target_revision_id,k.current_revision_id) AS targetRevision,l.role
    FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.owner_revision_id
    JOIN knowledge_record owner ON owner.record_id=r.record_id JOIN knowledge_record k ON k.record_id=l.target_record_id
    WHERE l.rowid>? AND (l.owner_revision_id=? OR l.target_record_id=? AND coalesce(l.target_revision_id,k.current_revision_id)=? AND owner.current_revision_id=l.owner_revision_id)
      AND owner.deleted_at IS NULL AND k.deleted_at IS NULL ORDER BY l.rowid LIMIT ?`)
    .all(after, focus.revisionId, recordId, focus.revisionId, limit + 1) as
      { id: number; ownerRevision: string; ownerRecord: string; targetRevision: string; targetRecord: string; role: KnowledgeLink['role'] }[];
  const nodes = new Map<string, ReturnType<KnowledgeStore['reference']> & { label: string; preview: true }>();
  const label = statements.prepare(`SELECT substr(CASE WHEN k.kind='source' THEN p.inline_text ELSE
    coalesce(json_extract(p.inline_text,'$.text'),json_extract(p.inline_text,'$.relation'),json_extract(p.inline_text,'$.summary'),json_extract(p.inline_text,'$.name'),'') END,1,?) AS text
    FROM knowledge_revision r JOIN knowledge_record k USING(record_id) JOIN payload p ON p.payload_id=r.content_payload_id WHERE r.revision_id=?`);
  const add = (id: string, revision: string) => {
    if (nodes.has(revision)) return;
    const ref = knowledge.reference(id, revision); if (!ref) return;
    const text = (label.get(connectionPolicy.previewCharacters, revision) as { text: string }).text;
    nodes.set(revision, { ...ref, label: text, preview: true });
  };
  add(focus.recordId, focus.revisionId);
  const page = rows.slice(0, limit);
  for (const edge of page) { add(edge.ownerRecord, edge.ownerRevision); add(edge.targetRecord, edge.targetRevision); }
  return { focus, nodes: [...nodes.values()], edges: page.filter(edge => nodes.has(edge.ownerRevision) && nodes.has(edge.targetRevision))
    .map(edge => ({ id: edge.id, from: edge.ownerRevision, to: edge.targetRevision, role: edge.role })),
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    qualification: 'Connection labels are previews. Inspect exact revisions for content, scope and qualifications before relying on them.' };
}
