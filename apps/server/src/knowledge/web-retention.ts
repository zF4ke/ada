import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { SourceDocument } from '../work/web-sources.ts';
import type { KnowledgeStore } from './store.ts';
import { documentIdentity } from './document-pages.ts';

export type WebOriginal = { hash: string; bytes: number };
const conflict = (message: string): never => { throw new CommandError('conflict', message); };
function contentIdentity(document: SourceDocument) {
  const url = new URL(document.url); url.hash = '';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new CommandError('invalid_input', 'Invalid retained web URL.');
  const extraction = document.extraction;
  const retrieval = document.retrieval;
  // Attempt timestamps, requested aliases, statuses and excerpt ranges do not identify a document.
  return createHash('sha256').update(JSON.stringify(['ada-web-document-v1', url.href, document.hash, document.bytes,
    document.contentType, document.title, createHash('sha256').update(document.text).digest('hex'),
    extraction ? [extraction.version, extraction.charset, extraction.selector ?? null, extraction.jsonPath ?? null, extraction.fields ?? null] : null,
    retrieval ? [retrieval.provider, retrieval.transportUrl, retrieval.format, retrieval.upstreamStatus, retrieval.freshness] : null])).digest('hex');
}

/** Reuse only a complete, accessible immutable source/original pair within this task. */
export function retainWebDocument(db: Database.Database, knowledge: Pick<KnowledgeStore, 'sourceIdentity' | 'inspect' | 'capture' | 'commit'>,
  taskId: string, document: SourceDocument, asset: WebOriginal) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(taskId) || document.hash !== asset.hash || document.bytes !== asset.bytes ||
    !/^[a-f0-9]{64}$/.test(asset.hash) || !Number.isSafeInteger(asset.bytes) || asset.bytes < 0) throw new CommandError('invalid_input', 'Invalid retained web document identity.');
  const key = contentIdentity(document), namespace = `ada/web/${taskId}`, externalId = `document-v1/${key}`;
  const originalId = documentIdentity(['web-original-record-v1', namespace, key]);
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM knowledge_deletion_job d,json_each(d.plan,'$.assetHashes') a WHERE d.state='files_pending' AND a.value=?").get(asset.hash)) conflict('This asset still has pending deletion work.');
    const verified = db.prepare('SELECT bytes FROM managed_asset WHERE hash=?').get(asset.hash) as { bytes: number } | undefined;
    if (!verified || verified.bytes !== asset.bytes) conflict('The original web bytes have not been verified.');
    const source = knowledge.sourceIdentity(namespace, externalId), original = knowledge.inspect(originalId);
    if (source) {
      if (!original) return conflict('The retained original web document is no longer available.');
      if (source.content.kind !== 'source' || source.origin !== 'observation' || source.content.origin !== 'observation' || source.number !== 1 || !source.current || contentIdentity(JSON.parse(source.content.text) as SourceDocument) !== key ||
        !original.current || original.number !== 1 || original.content.kind !== 'asset' || original.content.hash !== asset.hash || original.content.bytes !== asset.bytes ||
        original.content.mediaType !== (document.contentType.split(';')[0] || 'text/plain') ||
        !isDeepStrictEqual(original.links, [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }])) conflict('The retained web document pair is no longer available unchanged.');
      return { source: { recordId: source.recordId, revisionId: source.revisionId }, original: { recordId: original.recordId, revisionId: original.revisionId, ...asset } };
    }
    // An erased original or source must never be replaced under fresh random identities.
    if (db.prepare('SELECT 1 FROM knowledge_record WHERE record_id=? UNION SELECT 1 FROM knowledge_erasure WHERE record_id=? UNION SELECT 1 FROM knowledge_sync_tombstone WHERE record_id=?').get(originalId, originalId, originalId)) conflict('The original web document was deleted or is unavailable.');
    const captured = knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation',
      text: JSON.stringify(document), occurredAt: document.retrievedAt, external: { namespace, id: externalId } } });
    const [created] = knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: originalId, revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', name: document.retrieval ? 'Hosted reader response' : 'Original web response', mediaType: document.contentType.split(';')[0] || 'text/plain', ...asset,
        purpose: document.retrieval ? `Jina Reader transport response for ${document.url} from ${document.retrieval.transportUrl}` : `Original response from ${document.url}` },
      links: [{ recordId: captured.recordId, revisionId: captured.revisionId, role: 'derived_from' }] }] });
    return { source: { recordId: captured.recordId, revisionId: captured.revisionId }, original: { recordId: created!.recordId, revisionId: created!.revisionId, ...asset } };
  })();
}
