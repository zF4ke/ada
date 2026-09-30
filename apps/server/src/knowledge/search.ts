import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeCandidate, KnowledgeCandidates, RetrievalPolicy, RetrievalQuery } from '../../../../packages/protocol/src/retrieval.ts';
import type { KnowledgeStore } from './store.ts';
import { segmentRepresentation } from './segments.ts';
import { sourcePassages } from './passages.ts';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
export const retrievalPolicy: RetrievalPolicy = { version: 'hybrid-v2', lexical: 40, semantic: 40, experiences: 20, related: 64, rankOffset: 60, expansion: 'experiences' };
type Ref = { recordId: string; revisionId: string };
export const eligibleKnowledge = `SELECT k.record_id AS recordId,r.revision_id AS revisionId,k.kind,CASE WHEN k.kind<>'source' THEN p.inline_text END AS body
  FROM knowledge_record k JOIN knowledge_revision r ON r.revision_id=k.current_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
  WHERE k.deleted_at IS NULL AND p.deleted_at IS NULL AND r.status<>'superseded' AND k.record_id NOT IN (SELECT record_id FROM knowledge_sync_uncertain) AND (r.valid_from IS NULL OR r.valid_from<=@at)
    AND (r.valid_until IS NULL OR r.valid_until>@at) AND r.revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)
    AND CASE WHEN k.kind IN ('statement','relationship') AND json_extract(p.inline_text,'$.scope.basis')='explicit' THEN
      (json_type(p.inline_text,'$.scope.targets.taskIds') IS NULL OR @taskId IS NULL OR EXISTS(SELECT 1 FROM json_each(p.inline_text,'$.scope.targets.taskIds') WHERE value=@taskId))
      AND (json_type(p.inline_text,'$.scope.targets.applications') IS NULL OR @application IS NULL OR EXISTS(SELECT 1 FROM json_each(p.inline_text,'$.scope.targets.applications') WHERE value=@application))
      ELSE 1 END`;
const eligible = eligibleKnowledge;

function searchable(record: KnowledgeRevision): string {
  const value = record.content;
  switch (value.kind) {
    case 'source': return value.text;
    case 'statement': return [value.text, value.scope.description, ...value.scope.entities].join('\n');
    case 'relationship': return [value.relation, value.description, value.scope.description, ...value.scope.entities].join('\n');
    case 'experience': return value.summary;
    case 'asset': return `${value.name}\n${value.purpose}`;
    case 'group': return `${value.name}\n${value.purpose}`;
  }
}
export function vectorBytes(vector: number[], dimensions: number) {
  if (!Array.isArray(vector) || vector.length !== dimensions || !vector.every(value => Number.isFinite(value))) invalid('The vector does not match its embedding generation.');
  const maximum = vector.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  if (!maximum) invalid('The vector has no valid cosine direction.');
  const scaled = vector.map(value => value / maximum), length = Math.hypot(...scaled);
  const values = Float32Array.from(scaled, value => value / length);
  return Buffer.from(values.buffer);
}

/** Rebuildable search projections. Canonical revisions remain authoritative at read time. */
export class KnowledgeSearch {
  constructor(private readonly db: Database.Database, private readonly knowledge: Pick<KnowledgeStore, 'inspect' | 'lineage'>) {}
  synchronize() {
    return this.db.transaction(() => {
      const after = (this.db.prepare('SELECT coverage_sequence AS n FROM knowledge_search_state WHERE singleton=1').get() as { n: number }).n;
      const through = (this.db.prepare('SELECT coalesce(max(sequence),0) AS n FROM memory_change').get() as { n: number }).n;
      const changed = this.db.prepare(`SELECT DISTINCT record_id AS recordId FROM knowledge_change_record WHERE change_sequence>? AND change_sequence<=?`).all(after, through) as { recordId: string }[];
      for (const { recordId } of changed) {
        const record = this.knowledge.inspect(recordId);
        if (!record) { this.db.prepare('DELETE FROM knowledge_search_record WHERE record_id=?').run(recordId); continue; }
        const body = searchable(record);
        this.db.prepare(`INSERT INTO knowledge_search_record VALUES(?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET revision_id=excluded.revision_id,body=excluded.body,input_hash=excluded.input_hash`)
          .run(recordId, record.revisionId, body, digest(body));
      }
      this.db.prepare('UPDATE knowledge_search_state SET coverage_sequence=? WHERE singleton=1').run(through);
      return through;
    })();
  }
  private generation(id: string, allowSegments = false) {
    const space = this.db.prepare('SELECT generation,model,dimensions FROM embedding_generation WHERE generation=?').get(id) as { generation: string; model: string; dimensions: number } | undefined ?? invalid('Unknown embedding generation.');
    this.db.prepare("INSERT OR IGNORE INTO knowledge_index_generation VALUES(?,'typed-record-v1','cosine','l2')").run(id);
    const contract = this.db.prepare('SELECT input_version AS version,normalization FROM knowledge_index_generation WHERE generation=?').get(id) as { version: string; normalization: string };
    if ((contract.version !== 'typed-record-v1' && !(allowSegments && contract.version === segmentRepresentation)) || contract.normalization !== 'l2') throw new CommandError('conflict', 'A new input representation requires a new embedding generation.');
    return { ...space, segmented: contract.version === segmentRepresentation };
  }
  embeddingInputs(generation: string, limit = 16) {
    this.generation(generation);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid('Invalid embedding page.');
    this.synchronize();
    return this.db.prepare(`WITH eligible AS (${eligible}) SELECT s.record_id AS recordId,s.revision_id AS revisionId,s.body,s.input_hash AS inputHash
      FROM knowledge_search_record s JOIN eligible e ON e.revisionId=s.revision_id
      LEFT JOIN knowledge_vector v ON v.revision_id=s.revision_id AND v.generation=@generation AND v.input_hash=s.input_hash
      WHERE v.revision_id IS NULL ORDER BY s.rowid LIMIT @limit`).all({ generation, limit, at: new Date().toISOString(), taskId: null, application: null }) as (Ref & { body: string; inputHash: string })[];
  }
  storeVectors(generation: string, values: { revisionId: string; inputHash: string; vector: number[] }[]) {
    const space = this.generation(generation);
    if (!Array.isArray(values) || !values.length || values.length > 100 || new Set(values.map(item => item.revisionId)).size !== values.length) invalid('Invalid embedding batch.');
    return this.db.transaction(() => {
      this.synchronize();
      for (const value of values) {
        const current = this.db.prepare(`WITH eligible AS (${eligible}) SELECT s.input_hash AS hash FROM knowledge_search_record s JOIN eligible e ON e.revisionId=s.revision_id
          WHERE s.revision_id=@revision`).get({ revision: value.revisionId, at: new Date().toISOString(), taskId: null, application: null }) as { hash: string } | undefined;
        if (!current || current.hash !== value.inputHash) throw new CommandError('conflict', 'The embedding input is no longer current.');
        const bytes = vectorBytes(value.vector, space.dimensions);
        const prior = this.db.prepare('SELECT input_hash AS hash,vector FROM knowledge_vector WHERE generation=? AND revision_id=?').get(generation, value.revisionId) as { hash: string; vector: Buffer } | undefined;
        if (prior && (prior.hash !== value.inputHash || !prior.vector.equals(bytes))) throw new CommandError('conflict', 'That embedding identity already has a different result.');
        this.db.prepare('INSERT OR IGNORE INTO knowledge_vector VALUES(?,?,?,?,?)').run(generation, value.revisionId, value.inputHash, bytes, new Date().toISOString());
      }
    })();
  }
  query(request: RetrievalQuery): KnowledgeCandidates {
    if (!request || typeof request.text !== 'string' || request.text.length > 64_000 || request.directIds && (!Array.isArray(request.directIds) || request.directIds.some(id => typeof id !== 'string'))) invalid('Invalid knowledge query.');
    const policy = request.policy ?? retrievalPolicy;
    if (!policy.version || [policy.lexical, policy.semantic, policy.experiences, policy.related, policy.rankOffset].some(value => !Number.isSafeInteger(value) || value < 1 || value > 10_000)) invalid('Invalid retrieval policy.');
    if (policy.expansion !== undefined && !['evidence', 'relationships', 'experiences'].includes(policy.expansion)) invalid('Invalid retrieval expansion.');
    const date = request.at === undefined ? new Date() : new Date(request.at);
    if (!Number.isFinite(date.getTime())) invalid('Invalid retrieval time.');
    return this.db.transaction(() => {
      const memorySequence = this.synchronize(), filters = { at: date.toISOString(), taskId: request.taskId ?? null, application: request.application ?? null };
      const refs = this.db.prepare(eligible).all(filters) as (Ref & { kind: string; body: string })[];
      const eligibleIds = new Set(refs.map(row => row.recordId)), kinds = new Map(refs.map(row => [row.recordId, row.kind])), selected = new Map<string, KnowledgeCandidate>();
      const add = (ref: Ref, reason: KnowledgeCandidate['reasons'][number], rank?: number) => {
        if (!eligibleIds.has(ref.recordId)) return;
        const record = this.knowledge.inspect(ref.recordId, ref.revisionId);
        if (!record?.current) return;
        let candidate = selected.get(ref.recordId);
        if (!candidate) {
          candidate = { record, reasons: [], rankScore: 0, requiredBy: [], lineage: this.knowledge.lineage(record.recordId).map(({ recordId, revisionId }) => ({ recordId, revisionId })) };
          selected.set(ref.recordId, candidate);
        }
        if (!candidate.reasons.includes(reason)) { candidate.reasons.push(reason); if (rank !== undefined) candidate.rankScore += 1 / (policy.rankOffset + rank + 1); }
      };
      for (const ref of refs) {
        if (request.directIds?.includes(ref.recordId)) add(ref, 'direct');
        if (ref.kind === 'statement') {
          const value = JSON.parse(ref.body);
          if (value.mode === 'instruction' && value.uncertainty === 'asserted') add(ref, 'instruction');
        }
      }
      // Quote tokens independently: owner text is never executable FTS syntax.
      const tokens = [...new Set(request.text.match(/[\p{L}\p{N}\p{M}_]+/gu) ?? [])];
      const expression = tokens.map(token => `"${token.replaceAll('"', '""')}"`).join(' OR ');
      const lexical = expression ? this.db.prepare(`WITH eligible AS (${eligible})
        SELECT e.recordId,e.revisionId FROM knowledge_fts JOIN eligible e ON e.revisionId=knowledge_fts.revision_id
        WHERE knowledge_fts MATCH @expression ORDER BY bm25(knowledge_fts),e.recordId`).all({ ...filters, expression }) as Ref[] : [];
      const lineageKeys = new Map<string, string>();
      const lineageKey = (ref: Ref) => {
        let key = lineageKeys.get(ref.revisionId);
        if (key === undefined) {
          const sources = this.db.prepare(`WITH RECURSIVE ancestors(revision_id) AS (
            SELECT @revision UNION SELECT coalesce(l.target_revision_id,k.current_revision_id) FROM ancestors a
            JOIN knowledge_link l ON l.owner_revision_id=a.revision_id JOIN knowledge_record k ON k.record_id=l.target_record_id
            WHERE l.role IN ('derived_from','supports')
          ) SELECT DISTINCT r.record_id AS id FROM ancestors a JOIN knowledge_revision r USING(revision_id)
            JOIN knowledge_record k USING(record_id) WHERE k.kind='source' ORDER BY r.record_id`).all({ revision: ref.revisionId }) as { id: string }[];
          key = sources.map(row => row.id).join(':') || ref.recordId; lineageKeys.set(ref.revisionId, key);
        }
        return key;
      };
      const diversify = (pool: Ref[], limit: number) => {
        const unique: { ref: Ref; rank: number }[] = [], repeated: { ref: Ref; rank: number }[] = [], seen = new Set<string>();
        for (const [rank, ref] of pool.entries()) { const key = lineageKey(ref); (seen.has(key) ? repeated : unique).push({ ref, rank }); seen.add(key); if (unique.length >= limit) break; }
        return [...unique, ...repeated].slice(0, limit);
      };
      diversify(lexical, policy.lexical).forEach(({ ref, rank }) => add(ref, 'lexical', rank));
      if ((policy.expansion ?? 'experiences') === 'experiences') lexical.filter(ref => kinds.get(ref.recordId) === 'experience').slice(0, policy.experiences).forEach((ref, index) => add(ref, 'experience', index));
      let embedded = 0;
      if (request.embedding) {
        const space = this.generation(request.embedding.generation, true);
        const vectors = request.embedding.vectors ?? [request.embedding.vector];
        if (!vectors.length) invalid('An embedded query needs at least one segment.');
        const fused = new Map<string, Ref & { score: number }>();
        for (const vector of vectors) {
          const query = vectorBytes(vector, space.dimensions);
          const sql = space.segmented ? `WITH eligible AS (${eligible}) SELECT e.recordId,e.revisionId,min(vec_distance_cosine(v.vector,@query)) AS distance
            FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId JOIN knowledge_segment v ON v.revision_id=e.revisionId
            JOIN knowledge_segment_projection p ON p.generation=v.generation AND p.revision_id=v.revision_id
            WHERE v.generation=@generation AND p.input_hash=s.input_hash AND v.vector IS NOT NULL GROUP BY e.recordId,e.revisionId ORDER BY distance,e.recordId` :
            `WITH eligible AS (${eligible}) SELECT e.recordId,e.revisionId,vec_distance_cosine(v.vector,@query) AS distance
            FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId JOIN knowledge_vector v ON v.revision_id=e.revisionId
            WHERE v.generation=@generation AND v.input_hash=s.input_hash ORDER BY distance,e.recordId`;
          const distances = this.db.prepare(sql).all({ ...filters, query, generation: space.generation }) as (Ref & { distance: number })[];
          distances.filter(row => Number.isFinite(row.distance)).forEach((row, rank) => {
            const item = fused.get(row.recordId) ?? { recordId: row.recordId, revisionId: row.revisionId, score: 0 };
            item.score += 1 / (policy.rankOffset + rank + 1); fused.set(row.recordId, item);
          });
        }
        const semantic = [...fused.values()].sort((a, b) => b.score - a.score || a.recordId.localeCompare(b.recordId));
        // A partial source can match, but its unseen tail remains a coverage gap.
        embedded = space.segmented ? (this.db.prepare(`WITH eligible AS (${eligible}) SELECT count(*) AS complete FROM (
          SELECT e.revisionId FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId
          JOIN knowledge_segment_projection p ON p.revision_id=e.revisionId AND p.input_hash=s.input_hash
          JOIN knowledge_segment v ON v.revision_id=p.revision_id AND v.generation=p.generation
          WHERE p.generation=@generation AND p.error IS NULL GROUP BY e.revisionId HAVING count(v.vector)=count(*)
        )`).get({ ...filters, generation: space.generation }) as { complete: number }).complete : semantic.length;
        diversify(semantic, policy.semantic).forEach(({ ref, rank }) => add(ref, 'semantic', rank));
        if ((policy.expansion ?? 'experiences') === 'experiences') semantic.filter(ref => kinds.get(ref.recordId) === 'experience').slice(0, policy.experiences).forEach((ref, index) => add(ref, 'experience', index));
      }
      const neighbors = (seed: KnowledgeCandidate) => this.db.prepare(`SELECT k.record_id AS recordId,k.current_revision_id AS revisionId,l.role,l.owner_revision_id=@revision AS outbound FROM knowledge_link l
          JOIN knowledge_record k ON k.record_id=CASE WHEN l.owner_revision_id=@revision THEN l.target_record_id ELSE (SELECT record_id FROM knowledge_revision WHERE revision_id=l.owner_revision_id) END
          WHERE l.owner_revision_id=@revision OR l.target_record_id=@record AND l.owner_revision_id IN (SELECT current_revision_id FROM knowledge_record WHERE deleted_at IS NULL)
          ORDER BY CASE l.role WHEN 'challenges' THEN 0 WHEN 'qualifies' THEN 1 WHEN 'derived_from' THEN 2 WHEN 'supersedes' THEN 3 ELSE 4 END,k.record_id`).all({ revision: seed.record.revisionId, record: seed.record.recordId }) as (Ref & { role: string; outbound: number })[];
      const seeds = [...selected.values()].sort((a, b) => b.rankScore - a.rankScore || a.record.recordId.localeCompare(b.record.recordId));
      // Qualifications and challenges of any offered generalization survive popularity pressure.
      const queue = seeds.map(seed => ({ seed, root: seed.record.recordId }));
      const visited = new Set<string>();
      for (let index = 0; index < queue.length; index++) {
        const { seed, root } = queue[index]!;
        if (visited.has(`${seed.record.recordId}:${root}`)) continue;
        visited.add(`${seed.record.recordId}:${root}`);
        for (const ref of neighbors(seed)) {
          if (!['challenges', 'qualifies', 'derived_from', 'supports', 'supersedes'].includes(ref.role) || ['derived_from', 'supports'].includes(ref.role) && !ref.outbound) continue;
          if (!eligibleIds.has(ref.recordId)) {
            // A retired interpretation is a path to its qualifications, not actionable guidance.
            const retired = ref.role === 'supersedes' && ref.outbound ? this.knowledge.inspect(ref.recordId, ref.revisionId) : undefined;
            if (retired?.status === 'superseded') queue.push({ seed: { record: retired, reasons: [], rankScore: 0, requiredBy: [], lineage: [] }, root });
            continue;
          }
          add(ref, 'related'); const candidate = selected.get(ref.recordId)!;
          if (!candidate.requiredBy.includes(root)) candidate.requiredBy.push(root);
          queue.push({ seed: candidate, root });
        }
      }
      let related = 0;
      for (const seed of policy.expansion === 'evidence' ? [] : seeds) {
        for (const ref of neighbors(seed)) {
          if (selected.has(ref.recordId) || !eligibleIds.has(ref.recordId)) continue;
          if (related >= policy.related) continue;
          add(ref, 'related'); related++;
        }
      }
      const guidance = [...selected.values()].filter(item => item.reasons.includes('instruction') || item.reasons.includes('direct'));
      const citations = [...selected.values()].flatMap(item => item.record.links);
      for (const candidate of selected.values()) if (candidate.record.kind === 'source') {
        const semanticSpans: { start: number; end: number; distance: number }[] = [];
        if (request.embedding && this.generation(request.embedding.generation, true).segmented) {
          for (const vector of request.embedding.vectors ?? [request.embedding.vector]) semanticSpans.push(...this.db.prepare(`
            SELECT span_start AS start,span_end AS end,vec_distance_cosine(vector,?) AS distance FROM knowledge_segment
            WHERE generation=? AND revision_id=? AND vector IS NOT NULL ORDER BY distance,ordinal LIMIT 3`)
            .all(vectorBytes(vector, this.generation(request.embedding.generation, true).dimensions), request.embedding.generation, candidate.record.revisionId) as typeof semanticSpans);
        }
        candidate.passages = sourcePassages(candidate.record, request.text, citations, semanticSpans.sort((a, b) => a.distance - b.distance));
      }
      const candidates = [...selected.values()].filter(item => !guidance.includes(item)).sort((a, b) => b.rankScore - a.rankScore || a.record.recordId.localeCompare(b.record.recordId));
      const missingDirectIds = [...new Set(request.directIds ?? [])].filter(id => !eligibleIds.has(id));
      return { memorySequence, policy: { ...policy }, guidance, candidates, coverage: { lexicalVersion: 'typed-record-v1', lexicalSequence: memorySequence,
        eligible: refs.length, embedded, generation: request.embedding?.generation ?? null, missingDirectIds,
        ...(request.semanticError ? { semanticError: request.semanticError } : {}),
        limited: !request.embedding || embedded < refs.length || embedded > policy.semantic || lexical.length > policy.lexical || related >= policy.related || missingDirectIds.length > 0 } };
    })();
  }
}

export type SearchMethod = keyof KnowledgeSearch;
export type SearchRequest = { [K in SearchMethod]: { method: K; args: Parameters<KnowledgeSearch[K]> } }[SearchMethod];
export function executeSearch(store: KnowledgeSearch, request: SearchRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
