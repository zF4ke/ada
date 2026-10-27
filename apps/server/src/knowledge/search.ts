import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeCandidate, KnowledgeCandidates, RetrievalPolicy, RetrievalQuery } from '../../../../packages/protocol/src/retrieval.ts';
import type { KnowledgeStore } from './store.ts';
import { segmentRepresentation } from './segments.ts';
import { sourcePassages } from './passages.ts';
import { CandidateIndex, eligibleKnowledge, referenceEligibility } from './candidate-index.ts';
import { SqlStatements } from '../statements.ts';
import { TextProjection, type TextProjectionBudget } from './text-projection.ts';
export { eligibleKnowledge } from './candidate-index.ts';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
export const retrievalWorkingPolicy = {
  // Start with at most an original and one interpretation per shared ancestry.
  // Mandatory instructions and the required evidence closure are added separately.
  maximumRepresentativesPerLineage: 2,
} as const;
export const retrievalPolicy: RetrievalPolicy = { version: 'hybrid-v3', lexical: 40, semantic: 40, experiences: 20, related: 64, rankOffset: 60,
  expansion: 'experiences', maximumRepresentativesPerLineage: retrievalWorkingPolicy.maximumRepresentativesPerLineage };
type Ref = { recordId: string; revisionId: string };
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
  private readonly statements: SqlStatements;
  private readonly text: TextProjection;
  constructor(private readonly db: Database.Database, private readonly knowledge: Pick<KnowledgeStore, 'inspect' | 'reference' | 'lineageReferences'>) {
    this.statements = new SqlStatements(db);
    this.text = new TextProjection(db, recordId => {
      const record = this.knowledge.inspect(recordId);
      if (!record) { this.statements.prepare('DELETE FROM knowledge_search_record WHERE record_id=?').run(recordId); return; }
      const body = searchable(record);
      this.statements.prepare(`INSERT INTO knowledge_search_record VALUES(?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET revision_id=excluded.revision_id,body=excluded.body,input_hash=excluded.input_hash`)
        .run(recordId, record.revisionId, body, digest(body));
    });
  }
  references(taskId: string, directIds: string[], application?: string) {
    return new CandidateIndex(this.db, this.knowledge, { at: new Date().toISOString(), taskId, application: application ?? null }).references(directIds);
  }
  textPending() { return this.text.pending(); }
  synchronizePage(budget?: TextProjectionBudget) { return this.text.page(budget); }
  // Direct, synchronous stores retain their contract. The persistence worker drains
  // first with a yielding pump, then calls consumers without an intervening await.
  synchronize() { let page = this.synchronizePage(); while (!page.complete) page = this.synchronizePage(); return page.coverage; }
  private generation(id: string, allowSegments = false) {
    const space = this.statements.prepare('SELECT generation,model,dimensions FROM embedding_generation WHERE generation=?').get(id) as { generation: string; model: string; dimensions: number } | undefined ?? invalid('Unknown embedding generation.');
    this.statements.prepare("INSERT OR IGNORE INTO knowledge_index_generation VALUES(?,'typed-record-v1','cosine','l2')").run(id);
    const contract = this.statements.prepare('SELECT input_version AS version,normalization FROM knowledge_index_generation WHERE generation=?').get(id) as { version: string; normalization: string };
    if ((contract.version !== 'typed-record-v1' && !(allowSegments && contract.version === segmentRepresentation)) || contract.normalization !== 'l2') throw new CommandError('conflict', 'A new input representation requires a new embedding generation.');
    return { ...space, segmented: contract.version === segmentRepresentation };
  }
  embeddingInputs(generation: string, limit = 16) {
    this.generation(generation);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid('Invalid embedding page.');
    this.synchronize();
    return this.statements.prepare(`WITH eligible AS (${eligible}) SELECT s.record_id AS recordId,s.revision_id AS revisionId,s.body,s.input_hash AS inputHash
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
        const current = this.statements.prepare(`WITH eligible AS (${eligible}) SELECT s.input_hash AS hash FROM knowledge_search_record s JOIN eligible e ON e.revisionId=s.revision_id
          WHERE s.revision_id=@revision`).get({ revision: value.revisionId, at: new Date().toISOString(), taskId: null, application: null }) as { hash: string } | undefined;
        if (!current || current.hash !== value.inputHash) throw new CommandError('conflict', 'The embedding input is no longer current.');
        const bytes = vectorBytes(value.vector, space.dimensions);
        const prior = this.statements.prepare('SELECT input_hash AS hash,vector FROM knowledge_vector WHERE generation=? AND revision_id=?').get(generation, value.revisionId) as { hash: string; vector: Buffer } | undefined;
        if (prior && (prior.hash !== value.inputHash || !prior.vector.equals(bytes))) throw new CommandError('conflict', 'That embedding identity already has a different result.');
        this.statements.prepare('INSERT OR IGNORE INTO knowledge_vector VALUES(?,?,?,?,?)').run(generation, value.revisionId, value.inputHash, bytes, new Date().toISOString());
      }
    })();
  }
  query(request: RetrievalQuery): KnowledgeCandidates {
    if (!request || typeof request.text !== 'string' || request.text.length > 64_000 || request.directIds && (!Array.isArray(request.directIds) || request.directIds.some(id => typeof id !== 'string'))) invalid('Invalid knowledge query.');
    if (request.hydrationBudgetBytes !== undefined && (!Number.isSafeInteger(request.hydrationBudgetBytes) || request.hydrationBudgetBytes < 0 || request.hydrationBudgetBytes > 32_000_000)) invalid('Invalid knowledge hydration budget.');
    if (request.maximumHydratedRecords !== undefined && (!Number.isSafeInteger(request.maximumHydratedRecords) || request.maximumHydratedRecords < 0 || request.maximumHydratedRecords > 512)) invalid('Invalid knowledge hydration count.');
    for (const value of [request.capturedAfter, request.capturedBefore]) if (value !== undefined && (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))) invalid('Invalid capture-time bound.');
    const capturedAfter = request.capturedAfter === undefined ? null : new Date(request.capturedAfter).toISOString();
    const capturedBefore = request.capturedBefore === undefined ? null : new Date(request.capturedBefore).toISOString();
    if (capturedAfter && capturedBefore && capturedAfter >= capturedBefore) invalid('The capture-time window must have a positive duration.');
    const policy = { ...(request.policy ?? retrievalPolicy), maximumRepresentativesPerLineage: request.policy?.maximumRepresentativesPerLineage ?? retrievalWorkingPolicy.maximumRepresentativesPerLineage };
    if (!policy.version || [policy.lexical, policy.semantic, policy.experiences, policy.related, policy.rankOffset].some(value => !Number.isSafeInteger(value) || value < 1 || value > 10_000)) invalid('Invalid retrieval policy.');
    if (policy.expansion !== undefined && !['evidence', 'relationships', 'experiences'].includes(policy.expansion)) invalid('Invalid retrieval expansion.');
    if (!Number.isSafeInteger(policy.maximumRepresentativesPerLineage) || policy.maximumRepresentativesPerLineage < 1 || policy.maximumRepresentativesPerLineage > 10_000) invalid('Invalid lineage selection policy.');
    const date = request.at === undefined ? new Date() : new Date(request.at);
    if (!Number.isFinite(date.getTime())) invalid('Invalid retrieval time.');
    return this.db.transaction(() => {
      const memorySequence = this.synchronize(), filters = { at: date.toISOString(), taskId: request.taskId ?? null, application: request.application ?? null };
      const index = new CandidateIndex(this.db, this.knowledge, filters), eligibleCount = index.eligibleCount;
      const selected = new Map<string, KnowledgeCandidate>();
      let hydratedBytes = 0;
      const hydrationOmissions = new Map<string, Ref & { requiredBy: string[]; reasons: KnowledgeCandidate['reasons'] }>();
      // Size canonical bodies and source quotations before reading their contents.
      // Metadata and derived passage projections are accounted separately at delivery.
      const hydrationSize = this.statements.prepare(`SELECT p.byte_length+length(CAST(r.attributes_json AS BLOB))+
        coalesce((SELECT sum(length(CAST(coalesce(span_quote,'') AS BLOB))) FROM knowledge_link WHERE owner_revision_id=r.revision_id),0) AS bytes
        FROM knowledge_revision r JOIN payload p ON p.payload_id=r.content_payload_id WHERE r.record_id=? AND r.revision_id=?`);
      const add = (ref: Ref, reason: KnowledgeCandidate['reasons'][number], rank?: number) => {
        if (!index.resolve(ref.recordId)) return;
        let candidate = selected.get(ref.recordId);
        if (!candidate) {
          const size = (hydrationSize.get(ref.recordId, ref.revisionId) as { bytes: number } | undefined)?.bytes ?? 0;
          if (request.hydrationBudgetBytes !== undefined && hydratedBytes + size > request.hydrationBudgetBytes || request.maximumHydratedRecords !== undefined && selected.size >= request.maximumHydratedRecords) {
            const omitted = hydrationOmissions.get(ref.recordId) ?? { ...ref, reasons: [], requiredBy: [] };
            if (!omitted.reasons.includes(reason)) omitted.reasons.push(reason);
            hydrationOmissions.set(ref.recordId, omitted); return;
          }
          const record = this.knowledge.inspect(ref.recordId, ref.revisionId);
          if (!record?.current) return;
          hydratedBytes += size;
          candidate = { record, reasons: [], rankScore: 0, requiredBy: [], lineage: this.knowledge.lineageReferences(record.recordId, record.revisionId) };
          selected.set(ref.recordId, candidate);
        }
        if (!candidate.reasons.includes(reason)) { candidate.reasons.push(reason); if (rank !== undefined) candidate.rankScore += 1 / (policy.rankOffset + rank + 1); }
      };
      for (const { ref, reasons } of index.seeds(request.directIds ?? [])) for (const reason of reasons) add(ref, reason);
      // Quote tokens independently: owner text is never executable FTS syntax.
      const tokens = [...new Set(request.text.match(/[\p{L}\p{N}\p{M}_]+/gu) ?? [])];
      const expression = tokens.map(token => `"${token.replaceAll('"', '""')}"`).join(' OR ');
      // Candidate dates constrain discovery, never the evidence/qualification closure.
      const captureFilter = ` AND (@capturedAfter IS NULL OR (SELECT min(recorded_at) FROM knowledge_revision WHERE record_id=e.recordId)>=@capturedAfter)
        AND (@capturedBefore IS NULL OR (SELECT min(recorded_at) FROM knowledge_revision WHERE record_id=e.recordId)<@capturedBefore)`;
      const lexical = expression ? this.statements.prepare(`WITH eligible AS (${referenceEligibility})
        SELECT e.recordId,e.revisionId,e.kind FROM knowledge_fts JOIN eligible e ON e.revisionId=knowledge_fts.revision_id
        WHERE knowledge_fts MATCH @expression ${captureFilter} ORDER BY bm25(knowledge_fts),e.recordId`).all({ ...filters, expression, capturedAfter, capturedBefore }) as (Ref & { kind: string })[] : capturedAfter || capturedBefore ?
        this.statements.prepare(`WITH eligible AS (${referenceEligibility}) SELECT e.recordId,e.revisionId,e.kind FROM eligible e
          WHERE 1 ${captureFilter} ORDER BY (SELECT min(recorded_at) FROM knowledge_revision WHERE record_id=e.recordId) DESC,e.recordId`)
          .all({ ...filters, capturedAfter, capturedBefore }) as (Ref & { kind: string })[] : [];
      const lineageKeys = new Map<string, string>();
      const lineageKey = (ref: Ref) => {
        let key = lineageKeys.get(ref.revisionId);
        if (key === undefined) {
          const sources = this.statements.prepare(`WITH RECURSIVE ancestors(revision_id) AS (
            SELECT @revision UNION SELECT coalesce(l.target_revision_id,k.current_revision_id) FROM ancestors a
            JOIN knowledge_link l ON l.owner_revision_id=a.revision_id JOIN knowledge_record k ON k.record_id=l.target_record_id
            WHERE l.role IN ('derived_from','supports')
          ) SELECT DISTINCT r.record_id AS id FROM ancestors a JOIN knowledge_revision r USING(revision_id)
            JOIN knowledge_record k USING(record_id) WHERE k.kind='source' ORDER BY r.record_id`).all({ revision: ref.revisionId }) as { id: string }[];
          key = sources.map(row => row.id).join(':') || ref.recordId; lineageKeys.set(ref.revisionId, key);
        }
        return key;
      };
      const lineageFiltered = new Set<string>();
      const diversify = (pool: Ref[], limit: number) => {
        const unique: { ref: Ref; rank: number }[] = [], repeated: { ref: Ref; rank: number }[] = [], seen = new Map<string, number>();
        for (const [rank, ref] of pool.entries()) {
          if (!index.resolve(ref.recordId)) continue;
          const key = lineageKey(ref), count = seen.get(key) ?? 0;
          if (count < policy.maximumRepresentativesPerLineage) (count ? repeated : unique).push({ ref, rank });
          else lineageFiltered.add(ref.recordId);
          seen.set(key, count + 1);
          if (unique.length >= limit) break;
        }
        return [...unique, ...repeated].slice(0, limit);
      };
      diversify(lexical, policy.lexical).forEach(({ ref, rank }) => add(ref, 'lexical', rank));
      if ((policy.expansion ?? 'experiences') === 'experiences') diversify(lexical.filter(ref => ref.kind === 'experience'), policy.experiences).forEach(({ ref, rank }) => add(ref, 'experience', rank));
      let embedded = 0;
      if (request.embedding) {
        const space = this.generation(request.embedding.generation, true);
        const vectors = request.embedding.vectors ?? [request.embedding.vector];
        if (!vectors.length) invalid('An embedded query needs at least one segment.');
        const fused = new Map<string, Ref & { kind: string; score: number }>();
        for (const vector of vectors) {
          const query = vectorBytes(vector, space.dimensions);
          // Reuse eligibility once so SQLite indexes the projection join instead of rescanning it per segment.
          const sql = space.segmented ? `WITH eligible AS MATERIALIZED (${eligible}) SELECT e.recordId,e.revisionId,e.kind,min(vec_distance_cosine(v.vector,@query)) AS distance
            FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId JOIN knowledge_segment v ON v.revision_id=e.revisionId
            JOIN knowledge_segment_projection p ON p.generation=v.generation AND p.revision_id=v.revision_id
            WHERE v.generation=@generation AND p.input_hash=s.input_hash AND v.vector IS NOT NULL ${captureFilter} GROUP BY e.recordId,e.revisionId ORDER BY distance,e.recordId` :
            `WITH eligible AS MATERIALIZED (${eligible}) SELECT e.recordId,e.revisionId,e.kind,vec_distance_cosine(v.vector,@query) AS distance
            FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId JOIN knowledge_vector v ON v.revision_id=e.revisionId
            WHERE v.generation=@generation AND v.input_hash=s.input_hash ${captureFilter} ORDER BY distance,e.recordId`;
          const distances = this.statements.prepare(sql).all({ ...filters, query, generation: space.generation, capturedAfter, capturedBefore }) as (Ref & { kind: string; distance: number })[];
          distances.filter(row => Number.isFinite(row.distance)).forEach((row, rank) => {
            const item = fused.get(row.recordId) ?? { recordId: row.recordId, revisionId: row.revisionId, kind: row.kind, score: 0 };
            item.score += 1 / (policy.rankOffset + rank + 1); fused.set(row.recordId, item);
          });
        }
        const semantic = [...fused.values()].sort((a, b) => b.score - a.score || a.recordId.localeCompare(b.recordId));
        // A partial source can match, but its unseen tail remains a coverage gap.
        embedded = space.segmented ? (this.statements.prepare(`WITH eligible AS MATERIALIZED (${eligible}) SELECT count(*) AS complete FROM (
          SELECT e.revisionId FROM eligible e JOIN knowledge_search_record s ON s.revision_id=e.revisionId
          JOIN knowledge_segment_projection p ON p.revision_id=e.revisionId AND p.input_hash=s.input_hash
          JOIN knowledge_segment v ON v.revision_id=p.revision_id AND v.generation=p.generation
          WHERE p.generation=@generation AND p.error IS NULL GROUP BY e.revisionId HAVING count(v.vector)=count(*)
        )`).get({ ...filters, generation: space.generation }) as { complete: number }).complete : semantic.length;
        diversify(semantic, policy.semantic).forEach(({ ref, rank }) => add(ref, 'semantic', rank));
        if ((policy.expansion ?? 'experiences') === 'experiences') diversify(semantic.filter(ref => ref.kind === 'experience'), policy.experiences).forEach(({ ref, rank }) => add(ref, 'experience', rank));
      }
      const seeds = [...selected.values()].sort((a, b) => b.rankScore - a.rankScore || a.record.recordId.localeCompare(b.record.recordId));
      // Qualifications and challenges of any offered generalization survive popularity pressure.
      for (const { ref, requiredBy } of index.required(seeds.map(seed => seed.record))) {
        add(ref, 'related'); const candidate = selected.get(ref.recordId);
        if (candidate) candidate.requiredBy = requiredBy;
        else if (hydrationOmissions.has(ref.recordId)) hydrationOmissions.get(ref.recordId)!.requiredBy = requiredBy;
      }
      let related = 0;
      const relatedLineages = new Map<string, number>();
      for (const candidate of selected.values()) {
        const key = lineageKey(candidate.record);
        relatedLineages.set(key, (relatedLineages.get(key) ?? 0) + 1);
      }
      const frontier = (policy.expansion === 'evidence' ? [] : seeds).map(seed=>({record:seed.record,depth:0}));
      const expanded = new Set<string>();
      for (let position=0;position<frontier.length;position++) {
        const seed=frontier[position]!;
        if(expanded.has(seed.record.recordId))continue;
        expanded.add(seed.record.recordId);
        for (const ref of index.neighbors(seed.record)) {
          // Cross a discovered relationship or group once, within the same related-record budget.
          if(seed.depth>0&&!(ref.outbound&&(seed.record.kind==='relationship'&&ref.role==='participant'||seed.record.kind==='group'&&ref.role==='member')))continue;
          const existing=selected.get(ref.recordId)?.record;
          if(existing){
            if(seed.depth===0&&(existing.kind==='relationship'||existing.kind==='group'))frontier.push({record:existing,depth:1});
            continue;
          }
          if (!index.resolve(ref.recordId)) continue;
          if (related >= policy.related) continue;
          const key = lineageKey(ref), count = relatedLineages.get(key) ?? 0;
          if (count >= policy.maximumRepresentativesPerLineage) { lineageFiltered.add(ref.recordId); continue; }
          add(ref, 'related'); related++;
          relatedLineages.set(key, count + 1);
          const record=selected.get(ref.recordId)?.record;
          if(seed.depth===0&&record&&(record.kind==='relationship'||record.kind==='group'))frontier.push({record,depth:1});
        }
      }
      // Newly discovered interpretations need the same evidence and qualifications as ranked hits.
      for (const {ref,requiredBy} of index.required([...selected.values()].map(item=>item.record))) {
        add(ref,'related'); const candidate=selected.get(ref.recordId);
        if(candidate)candidate.requiredBy=[...new Set([...candidate.requiredBy,...requiredBy])];
        else if(hydrationOmissions.has(ref.recordId))hydrationOmissions.get(ref.recordId)!.requiredBy=[...new Set([...hydrationOmissions.get(ref.recordId)!.requiredBy,...requiredBy])];
      }
      const guidance = [...selected.values()].filter(item => item.reasons.includes('instruction') || item.reasons.includes('direct'));
      const citations = [...selected.values()].flatMap(item => item.record.links);
      for (const candidate of selected.values()) if (candidate.record.kind === 'source') {
        const semanticSpans: { start: number; end: number; distance: number }[] = [];
        if (request.embedding && this.generation(request.embedding.generation, true).segmented) {
          for (const vector of request.embedding.vectors ?? [request.embedding.vector]) semanticSpans.push(...this.statements.prepare(`
            SELECT span_start AS start,span_end AS end,vec_distance_cosine(vector,?) AS distance FROM knowledge_segment
            WHERE generation=? AND revision_id=? AND vector IS NOT NULL ORDER BY distance,ordinal LIMIT 3`)
            .all(vectorBytes(vector, this.generation(request.embedding.generation, true).dimensions), request.embedding.generation, candidate.record.revisionId) as typeof semanticSpans);
        }
        candidate.passages = sourcePassages(candidate.record, request.text, citations, semanticSpans.sort((a, b) => a.distance - b.distance));
      }
      const candidates = [...selected.values()].filter(item => !guidance.includes(item)).sort((a, b) => b.rankScore - a.rankScore || a.record.recordId.localeCompare(b.record.recordId));
      const missingDirectIds = [...new Set(request.directIds ?? [])].filter(id => !index.resolve(id));
      const omittedByLineage = [...lineageFiltered].filter(id => !selected.has(id)).length;
      return { memorySequence, policy: { ...policy }, guidance, candidates, coverage: { lexicalVersion: 'typed-record-v1', lexicalSequence: memorySequence,
        eligible: eligibleCount, embedded, generation: request.embedding?.generation ?? null, missingDirectIds, lineageFiltered: omittedByLineage,
        hydratedBytes, ...(hydrationOmissions.size ? { hydrationOmissions: [...hydrationOmissions.values()] } : {}),
        ...(request.semanticError ? { semanticError: request.semanticError } : {}),
        limited: !request.embedding || embedded < eligibleCount || embedded > policy.semantic || lexical.length > policy.lexical || related >= policy.related || missingDirectIds.length > 0 || omittedByLineage > 0 || hydrationOmissions.size > 0 } };
    })();
  }
}

export type SearchMethod = keyof KnowledgeSearch;
export type SearchRequest = { [K in SearchMethod]: { method: K; args: Parameters<KnowledgeSearch[K]> } }[SearchMethod];
export function executeSearch(store: KnowledgeSearch, request: SearchRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
