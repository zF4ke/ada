import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { eligibleKnowledge, vectorBytes, type KnowledgeSearch } from './search.ts';
import { segmentRepresentation, type TextSegment } from './segments.ts';
import { embeddingLimits } from '../models/embedding-input.ts';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
type SegmentRef = { revisionId: string; ordinal: number; inputHash: string };
export type EmbeddingBatch = { id: string; generation: string; state: string; items: SegmentRef[]; input: string[] };
type ProjectionInput = { revisionId: string; hash: string; body: string };
const filters = () => ({ at: new Date().toISOString(), taskId: null, application: null });
const conflict = (message: string): never => { throw new CommandError('conflict', message); };

/** Durable jobs keep paid indexing retries explicit and bind results to exact current source slices. */
export class KnowledgeIndex {
  constructor(private readonly db: Database.Database, private readonly search: Pick<KnowledgeSearch, 'synchronize'>) {}
  generation(id: string) {
    const space = this.db.prepare('SELECT model,dimensions FROM embedding_generation WHERE generation=?').get(id) as { model: string; dimensions: number } | undefined;
    if (!space || space.model !== 'openai/text-embedding-3-small') return conflict('This tokenizer requires the configured text embedding 3 small generation.');
    this.db.prepare("INSERT OR IGNORE INTO knowledge_index_generation VALUES(?,?,'cosine','l2')").run(id, segmentRepresentation);
    const contract = this.db.prepare('SELECT input_version AS version FROM knowledge_index_generation WHERE generation=?').get(id) as { version: string };
    if (contract.version !== segmentRepresentation) conflict('A different indexing representation requires a new generation.');
    return space;
  }
  recover() {
    this.db.prepare("UPDATE knowledge_embedding_batch SET state='failed',error='Indexing was interrupted. Its recorded model attempt remains diagnostic evidence.',ended_at=? WHERE state='running'").run(new Date().toISOString());
    this.recoverInterrupted();
  }
  private recoverInterrupted() {
    this.db.prepare(`UPDATE knowledge_embedding_batch AS failed SET state='retired' WHERE state='failed' AND (lower(error) LIKE '%abort%' OR lower(error) LIKE '%interrupted%')
      AND (SELECT count(*) FROM knowledge_embedding_batch old WHERE old.generation=failed.generation AND old.items=failed.items AND old.state='retired')<2`).run();
  }
  private current(ref: SegmentRef, generation: string) {
    const row = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT p.body,s.span_start AS start,s.span_end AS end,s.input_hash AS hash
      FROM knowledge_segment s JOIN eligible e ON e.revisionId=s.revision_id JOIN knowledge_search_record p ON p.revision_id=e.revisionId
      WHERE s.generation=@generation AND s.revision_id=@revisionId AND s.ordinal=@ordinal`).get({ ...filters(), generation, revisionId: ref.revisionId, ordinal: ref.ordinal }) as { body: string; start: number; end: number; hash: string } | undefined;
    if (!row || row.hash !== ref.inputHash) return undefined;
    const text = row.body.slice(row.start, row.end);
    return digest(text) === ref.inputHash ? text : undefined;
  }
  private load(id: string): EmbeddingBatch | undefined {
    const row = this.db.prepare('SELECT generation,state,items FROM knowledge_embedding_batch WHERE batch_id=?').get(id) as { generation: string; state: string; items: string } | undefined;
    if (!row) return undefined;
    const items = JSON.parse(row.items) as SegmentRef[], input = items.map(ref => this.current(ref, row.generation));
    if (input.some(text => text === undefined)) return undefined;
    return { id, generation: row.generation, state: row.state, items, input: input as string[] };
  }
  project(generation: string, revisionId: string, inputHash: string, segments: TextSegment[], error: string | null = null) {
    return this.db.transaction(() => {
      this.generation(generation); this.search.synchronize();
      const input = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT s.input_hash AS hash,s.body FROM knowledge_search_record s JOIN eligible e ON e.revisionId=s.revision_id WHERE s.revision_id=@revisionId`)
        .get({ ...filters(), revisionId }) as { hash: string; body: string } | undefined;
      if (!input || input.hash !== inputHash) return false;
      if (this.db.prepare('SELECT 1 FROM knowledge_segment_projection WHERE generation=? AND revision_id=?').get(generation, revisionId)) return true;
      let end = 0, previousStart = -1;
      if (!error) {
        for (const [index, segment] of segments.entries()) {
          if (segment.ordinal !== index || !Number.isSafeInteger(segment.start) || !Number.isSafeInteger(segment.end) || segment.start < 0 || segment.start > end || segment.start <= previousStart || segment.end <= end || segment.end > input.body.length ||
            !Number.isSafeInteger(segment.tokens) || segment.tokens < 1 || segment.tokens > embeddingLimits.inputTokens || segment.text !== input.body.slice(segment.start, segment.end) || digest(segment.text) !== segment.inputHash) conflict('Invalid segment coverage or source identity.');
          end = segment.end; previousStart = segment.start;
        }
        if (end !== input.body.length) conflict('Segment projection omitted part of the source.');
      } else if (segments.length) conflict('A failed source cannot also contain indexed segments.');
      this.db.prepare('INSERT INTO knowledge_segment_projection VALUES(?,?,?,?)').run(generation, revisionId, inputHash, error);
      for (const segment of segments) this.db.prepare('INSERT INTO knowledge_segment VALUES(?,?,?,?,?,?,?,NULL,NULL)').run(generation, revisionId, segment.ordinal, segment.start, segment.end, segment.tokens, segment.inputHash);
      return true;
    })();
  }
  plan(generation: string): { batch?: EmbeddingBatch; sources?: ProjectionInput[]; more: boolean } {
    return this.db.transaction(() => {
      this.generation(generation); this.search.synchronize(); this.recoverInterrupted();
      for (const { id } of this.db.prepare("SELECT batch_id AS id FROM knowledge_embedding_batch WHERE generation=? AND state='prepared' ORDER BY created_at").all(generation) as { id: string }[]) {
        const batch = this.load(id); if (batch) return { batch, more: true };
        this.db.prepare("UPDATE knowledge_embedding_batch SET state='obsolete',ended_at=? WHERE batch_id=?").run(new Date().toISOString(), id);
      }
      const inputs = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT p.revision_id AS revisionId,p.input_hash AS hash,p.body
        FROM knowledge_search_record p JOIN eligible e ON e.revisionId=p.revision_id
        LEFT JOIN knowledge_segment_projection s ON s.generation=@generation AND s.revision_id=p.revision_id
        WHERE s.revision_id IS NULL ORDER BY p.rowid LIMIT 4`).all({ ...filters(), generation }) as ProjectionInput[];
      const pending = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT s.revision_id AS revisionId,s.ordinal,s.input_hash AS inputHash,s.tokens
        FROM knowledge_segment s JOIN eligible e ON e.revisionId=s.revision_id WHERE s.generation=@generation AND s.vector IS NULL
        AND NOT EXISTS (SELECT 1 FROM knowledge_embedding_batch b,json_each(b.items) item WHERE b.generation=@generation AND b.state IN ('prepared','running','failed')
          AND json_extract(item.value,'$.revisionId')=s.revision_id AND json_extract(item.value,'$.ordinal')=s.ordinal)
        ORDER BY s.rowid LIMIT 32`).all({ ...filters(), generation }) as (SegmentRef & { tokens: number })[];
      const items: SegmentRef[] = []; let tokens = 0;
      for (const item of pending) {
        if (tokens + item.tokens > embeddingLimits.batchTokens) break;
        items.push({ revisionId: item.revisionId, ordinal: item.ordinal, inputHash: item.inputHash }); tokens += item.tokens;
      }
      if (!items.length) return { sources: inputs, more: inputs.length > 0 };
      const id = randomUUID();
      this.db.prepare("INSERT INTO knowledge_embedding_batch VALUES(?,?,'prepared',?,NULL,?,NULL)").run(id, generation, JSON.stringify(items), new Date().toISOString());
      return { batch: this.load(id)!, more: true };
    })();
  }
  begin(id: string) {
    return this.db.transaction(() => {
      this.search.synchronize(); const batch = this.load(id);
      if (!batch || batch.state !== 'prepared') return conflict('The embedding job changed before dispatch.');
      this.db.prepare("UPDATE knowledge_embedding_batch SET state='running' WHERE batch_id=?").run(id); return batch;
    })();
  }
  finish(id: string, generation: string, vectors: number[][]) {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT generation,state,items FROM knowledge_embedding_batch WHERE batch_id=?').get(id) as { generation: string; state: string; items: string } | undefined;
      if (!row || row.generation !== generation || !['running','complete','obsolete'].includes(row.state)) return conflict('Unexpected embedding result.');
      const items = JSON.parse(row.items) as SegmentRef[], space = this.generation(generation);
      if (vectors.length !== items.length) return conflict('Embedding result count does not match its job.');
      const normalized = vectors.map(vector => vectorBytes(vector, space.dimensions));
      this.search.synchronize(); let retained = 0;
      for (const [index, item] of items.entries()) {
        if (this.current(item, generation) === undefined) continue;
        const prior = this.db.prepare('SELECT vector FROM knowledge_segment WHERE generation=? AND revision_id=? AND ordinal=?').get(generation, item.revisionId, item.ordinal) as { vector: Buffer | null };
        if (prior.vector && !prior.vector.equals(normalized[index]!)) return conflict('A segment already has a different embedding result.');
        this.db.prepare('UPDATE knowledge_segment SET vector=?,indexed_at=coalesce(indexed_at,?) WHERE generation=? AND revision_id=? AND ordinal=?')
          .run(normalized[index]!, new Date().toISOString(), generation, item.revisionId, item.ordinal); retained++;
      }
      this.db.prepare('UPDATE knowledge_embedding_batch SET state=?,ended_at=? WHERE batch_id=?').run(retained ? 'complete' : 'obsolete', new Date().toISOString(), id);
      return { retained, discarded: items.length - retained };
    })();
  }
  fail(id: string, error: string) {
    this.db.prepare("UPDATE knowledge_embedding_batch SET state='failed',error=?,ended_at=? WHERE batch_id=? AND state IN ('prepared','running')").run(error, new Date().toISOString(), id);
  }
  retry(generation: string) {
    this.db.transaction(() => {
      this.db.prepare("UPDATE knowledge_embedding_batch SET state='retired' WHERE generation=? AND state='failed'").run(generation);
      this.db.prepare('DELETE FROM knowledge_query_vector WHERE generation=? AND error IS NOT NULL').run(generation);
      this.db.prepare('DELETE FROM knowledge_segment_projection WHERE generation=? AND error IS NOT NULL').run(generation);
    })();
  }
  query(generation: string, inputHash: string) {
    const row = this.db.prepare('SELECT vectors,attempt_ids AS attempts,error,retry_at AS retryAt,retryable FROM knowledge_query_vector WHERE generation=? AND input_hash=?').get(generation, inputHash) as { vectors: string; attempts: string; error: string | null; retryAt: string | null; retryable: number } | undefined;
    return row ? { vectors: JSON.parse(row.vectors) as number[][], attempts: JSON.parse(row.attempts) as string[], error: row.error, retryAt: row.retryAt, retryable: Boolean(row.retryable) } : undefined;
  }
  saveQuery(generation: string, inputHash: string, vectors: number[][], attempts: string[], error: string | null = null, retryable = false, retryAt: string | null = null) {
    const space = this.generation(generation);
    if (!/^[a-f0-9]{64}$/.test(inputHash) || !Array.isArray(vectors) || !error && !vectors.length) conflict('Invalid query embedding identity.');
    for (const vector of vectors) vectorBytes(vector, space.dimensions);
    const prior = this.query(generation, inputHash);
    if (prior && !prior.error) return prior;
    this.db.prepare(`INSERT INTO knowledge_query_vector(generation,input_hash,vectors,attempt_ids,error,retry_at,retryable) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(generation,input_hash) DO UPDATE SET vectors=excluded.vectors,attempt_ids=excluded.attempt_ids,error=excluded.error,retry_at=excluded.retry_at,retryable=excluded.retryable`)
      .run(generation, inputHash, JSON.stringify(vectors), JSON.stringify(attempts), error, retryAt, Number(retryable));
    return this.query(generation, inputHash)!;
  }
  querySegment(generation: string, inputHash: string, ordinal: number, segmentHash: string) {
    const row = this.db.prepare('SELECT vectors,attempt_ids AS attempts FROM knowledge_query_segment WHERE generation=? AND input_hash=? AND ordinal=? AND segment_hash=?')
      .get(generation, inputHash, ordinal, segmentHash) as { vectors: string; attempts: string } | undefined;
    return row ? { vectors: JSON.parse(row.vectors) as number[][], attempts: JSON.parse(row.attempts) as string[] } : undefined;
  }
  saveQuerySegment(generation: string, inputHash: string, ordinal: number, segmentHash: string, vectors: number[][], attempts: string[]) {
    const space = this.generation(generation);
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !vectors.length || !/^[a-f0-9]{64}$/.test(inputHash) || !/^[a-f0-9]{64}$/.test(segmentHash)) conflict('Invalid partial query identity.');
    for (const vector of vectors) vectorBytes(vector, space.dimensions);
    this.db.prepare('INSERT OR IGNORE INTO knowledge_query_segment VALUES(?,?,?,?,?,?)').run(generation, inputHash, ordinal, segmentHash, JSON.stringify(vectors), JSON.stringify(attempts));
  }
  retireBatch(id: string) {
    this.db.prepare("UPDATE knowledge_embedding_batch SET state='retired' WHERE batch_id=? AND state='failed'").run(id);
  }
  replacementBatch(id: string) {
    return this.db.transaction(() => {
      const previous = this.db.prepare("SELECT generation,items FROM knowledge_embedding_batch WHERE batch_id=? AND state='retired'").get(id) as { generation: string; items: string } | undefined;
      if (!previous) return conflict('Only a failed, retired embedding batch can be retried.');
      const replacement = randomUUID();
      this.db.prepare("INSERT INTO knowledge_embedding_batch VALUES(?,?,'prepared',?,NULL,?,NULL)").run(replacement, previous.generation, previous.items, new Date().toISOString());
      return this.begin(replacement);
    })();
  }
  finishLatest(id: string, generation: string, vectors: number[][]) {
    const original = this.db.prepare('SELECT items FROM knowledge_embedding_batch WHERE batch_id=?').get(id) as { items: string } | undefined;
    if (!original) return conflict('Unknown embedding batch.');
    const latest = this.db.prepare("SELECT batch_id AS id FROM knowledge_embedding_batch WHERE generation=? AND items=? AND state='running' ORDER BY rowid DESC LIMIT 1").get(generation, original.items) as { id: string } | undefined;
    return this.finish(latest?.id ?? id, generation, vectors);
  }
  status(generation: string) {
    const counts = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT count(*) AS segments,count(s.vector) AS indexed FROM knowledge_segment s JOIN eligible e ON e.revisionId=s.revision_id WHERE generation=@generation`).get({ ...filters(), generation }) as { segments: number; indexed: number };
    const errors = this.db.prepare("SELECT batch_id AS attemptId,error FROM knowledge_embedding_batch WHERE generation=? AND state='failed' ORDER BY created_at").all(generation) as { attemptId: string; error: string }[];
    const sources = this.db.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT p.revision_id AS revisionId,p.error FROM knowledge_segment_projection p JOIN eligible e ON e.revisionId=p.revision_id WHERE generation=@generation AND error IS NOT NULL`).all({ ...filters(), generation }) as { revisionId: string; error: string }[];
    const queryErrors = this.db.prepare('SELECT input_hash AS inputHash,error FROM knowledge_query_vector WHERE generation=? AND error IS NOT NULL').all(generation) as { inputHash: string; error: string }[];
    return { generation, ...counts, errors, sources, queryErrors };
  }
}

export type IndexMethod = keyof KnowledgeIndex;
export type IndexRequest = { [K in IndexMethod]: { method: K; args: Parameters<KnowledgeIndex[K]> } }[IndexMethod];
export function executeIndex(store: KnowledgeIndex, request: IndexRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
