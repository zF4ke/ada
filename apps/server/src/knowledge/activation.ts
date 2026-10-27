import type Database from 'better-sqlite3';
import { readContextJson, storeContextJson } from '../context-storage.ts';
import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeCandidates } from '../../../../packages/protocol/src/retrieval.ts';
import type { KnowledgeOffer, KnowledgeDecision, KnowledgeActivation } from '../../../../packages/protocol/src/activation.ts';
import type { RetrievalQuery } from '../../../../packages/protocol/src/retrieval.ts';
import type { KnowledgeStore } from './store.ts';
import type { KnowledgeSearch } from './search.ts';
import type { WorkStore } from '../work/store.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';
import { prepareKnowledgeRevision } from './content.ts';
import { consolidateKnowledge, validateConsolidation } from './consolidation.ts';
import { sourcePassages } from './passages.ts';
import { documentIdentity, documentPageChanges, findDocumentPageChanges, type DocumentTextExtraction } from './document-pages.ts';
import { documentFindRange } from './document-find.ts';
import { isDeepStrictEqual } from 'node:util';
import type { SourceDocument } from '../work/web-sources.ts';
import type { WebOriginal } from './web-retention.ts';

const text = { type: 'string', minLength: 1, maxLength: 64_000 };
const shape = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
export const knowledgeDecisionReviewSchema = { type: 'array', items: shape({ sequence: { type: 'integer', minimum: 1 }, disposition: { enum: ['applicable', 'irrelevant', 'uncertain'] }, reason: text }) };
export const knowledgeDecisionSelectionSchema = { type: 'array', items: shape({ recordId: text, revisionId: text, purpose: text }) };
export const knowledgeDecisionSchema = shape({ offerId: text,
  selections: knowledgeDecisionSelectionSchema,
  exclusions: { type: 'array', items: shape({ recordId: text, reason: text }) },
  reviews: knowledgeDecisionReviewSchema,
  gaps: { type: 'array', items: text },
});
const validate = new Ajv({ strict: true }).compile(knowledgeDecisionSchema);
const conflict = (message: string): never => { throw new CommandError('context_stale', message); };

/** Commits selected evidence and change review together; checks them again at dispatch. */
export class KnowledgeContext {
  constructor(private readonly db: Database.Database, private readonly knowledge: Pick<KnowledgeStore, 'inspect' | 'reference' | 'inspectPassage' | 'lineage' | 'commit' | 'retainWebDocument'>,
    private readonly search: Pick<KnowledgeSearch, 'query' | 'references'>, private readonly work: Pick<WorkStore, 'task' | 'rebaseProgress' | 'attempt' | 'markSent' | 'observe'>) {}
  currentReference(taskId: string) {
    return this.db.prepare('SELECT activation_id AS id FROM active_knowledge WHERE task_id=?').get(taskId) as { id: string } | undefined;
  }
  private unreadObligations(candidates: KnowledgeCandidates) {
    const receipt = candidates.recall, known = new Set(receipt?.gaps.filter(gap => gap.kind === 'required-evidence').flatMap(gap => gap.references ?? []).map(ref => `${ref.recordId}:${ref.revisionId}`));
    const unread = new Map<string, string>();
    for (const ref of receipt?.unreadDependencies ?? []) {
      if (!known.has(`${ref.recordId}:${ref.revisionId}`)) continue;
      const current = this.knowledge.reference(ref.recordId, ref.revisionId);
      if (!current?.current) conflict('Unread required context changed or is no longer accessible.');
      unread.set(ref.recordId, ref.revisionId);
    }
    return unread;
  }
  private reviewSeedMatcher(taskId: string) {
    const row = this.db.prepare('SELECT seeds FROM memory_review_job WHERE task_id=?').get(taskId) as { seeds: string } | undefined;
    const seeds = new Set<string>((row ? JSON.parse(row.seeds) as { recordId: string }[] : []).map(seed => seed.recordId));
    const derived = this.db.prepare(`WITH RECURSIVE evidence(id) AS (
      SELECT current_revision_id FROM knowledge_record WHERE record_id=? AND deleted_at IS NULL
      UNION SELECT l.target_revision_id FROM knowledge_link l JOIN evidence e ON l.owner_revision_id=e.id WHERE l.role='derived_from'
    ) SELECT r.record_id AS recordId FROM evidence e JOIN knowledge_revision r ON r.revision_id=e.id
      JOIN knowledge_record k ON k.record_id=r.record_id WHERE k.deleted_at IS NULL`);
    return (recordId: string) => seeds.has(recordId) || (derived.all(recordId) as { recordId: string }[]).some(ref => seeds.has(ref.recordId));
  }
  private reviewEvidence(taskId: string, references: string[]) {
    if (this.work.task(taskId)?.purpose !== 'memory-review') return;
    const matches = this.reviewSeedMatcher(taskId);
    for (const recordId of references) if (!matches(recordId)) {
      throw new CommandError('invalid_input', 'Automatic review changes must cite this batch of triggering evidence.');
    }
  }
  consolidate(claim: TaskClaim, attemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || attempt.adapter !== 'consolidate_knowledge') return conflict('Unknown consolidation operation.');
      if (attempt.outcome !== 'pending') return attempt;
      validateConsolidation(attempt.request);
      const request = attempt.request;
      this.reviewEvidence(claim.taskId, request.action === 'merge' ? request.records.map(ref => ref.recordId) :
        [request.recordId, ...(this.knowledge.inspect(request.recordId)?.links.filter(link => link.role === 'supersedes').map(link => link.recordId) ?? [])]);
      this.work.markSent(claim, attemptId);
      const records = consolidateKnowledge(this.knowledge, attempt.id, attempt.request);
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true,
        result: { records: records.map(record => ({ recordId: record.recordId, revisionId: record.revisionId, status: record.status })) } });
    })();
  }
  revise(claim: TaskClaim, attemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || attempt.adapter !== 'revise_knowledge') return conflict('Unknown knowledge revision operation.');
      if (attempt.outcome !== 'pending') return attempt;
      // Dispatch, knowledge, notifications and outcome are one local transaction.
      this.work.markSent(claim, attemptId);
      const { changes, reviews } = prepareKnowledgeRevision(attempt.request);
      if (this.work.task(claim.taskId)?.purpose === 'memory-review') {
        const matches = this.reviewSeedMatcher(claim.taskId);
        for (const change of changes) if (!matches(change.recordId) && !change.links.some(link => matches(link.recordId))) {
          throw new CommandError('invalid_input', 'Automatic review changes must cite this batch of triggering evidence.');
        }
      }
      const records = this.knowledge.commit({ id: attempt.id, causeId: attempt.id, changes }, reviews);
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true,
        result: { records: records.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })), reviewed: reviews.length } });
    })();
  }
  retainWebDocument(claim: TaskClaim, attemptId: string, document: SourceDocument, asset: WebOriginal) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || attempt.adapter !== 'read_web_sources' || attempt.outcome !== 'pending') return conflict('Unknown active web read.');
      const request = attempt.request as { sources?: { url?: unknown }[] };
      if (!Array.isArray(request.sources) || !request.sources.some(source => source.url === document.requestedUrl)) return conflict('The web response does not belong to this admitted source request.');
      this.work.markSent(claim, attemptId);
      return this.knowledge.retainWebDocument(claim.taskId, document, asset);
    })();
  }
  retainDocumentExtraction(claim: TaskClaim, attemptId: string, extracted: DocumentTextExtraction) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || !['extract_document', 'find_document'].includes(attempt.adapter) || attempt.outcome !== 'pending') return conflict('Unknown active document extraction.');
      const request = attempt.request as { recordId?: unknown; revisionId?: unknown; firstPage?: unknown; count?: unknown; queries?: unknown; maxPages?: unknown };
      let find: ReturnType<typeof documentFindRange> | undefined;
      if (attempt.adapter === 'find_document') {
        try { find = documentFindRange(request); } catch { throw new CommandError('invalid_input', 'Document search must match its admitted PDF range and queries.'); }
      }
      const first = find?.firstPage ?? request.firstPage, count = find?.count ?? request.count;
      if (typeof request.recordId !== 'string' || typeof request.revisionId !== 'string' || typeof first !== 'number' || typeof count !== 'number' || !Number.isSafeInteger(first) || first < 1 || !Number.isSafeInteger(count) || count < 1 || count > (find ? 200 : 20) ||
        typeof extracted.parser !== 'string' || !extracted.parser.trim() || extracted.parser.length > 256 || !Number.isSafeInteger(extracted.totalPages) || extracted.totalPages < first ||
        !Array.isArray(extracted.pages) || !extracted.pages.length || extracted.pages.length > count || extracted.pages.length !== Math.min(count, extracted.totalPages - first + 1) ||
        extracted.pages.some((page, index) => page.page !== first + index || typeof page.text !== 'string')) throw new CommandError('invalid_input', 'Extracted pages must match the admitted PDF range.');
      const operation = this.db.prepare('SELECT activation_id AS id FROM operation WHERE operation_id=?').get(attempt.operationId) as { id: string | null };
      if (!operation.id || this.currentReference(claim.taskId)?.id !== operation.id) return conflict('Document extraction lost its selected context.');
      this.assert(claim.taskId, operation.id); this.work.markSent(claim, attemptId);
      const source = this.knowledge.inspect(request.recordId, request.revisionId);
      if (source?.content.kind !== 'asset' || source.content.mediaType !== 'application/pdf') return conflict('The document evidence is no longer available.');
      const changes = find ? findDocumentPageChanges(source, extracted, find.queries).changes : documentPageChanges(source, extracted);
      const missing = changes.filter(change => {
        const existing = this.knowledge.inspect(change.recordId, change.revisionId);
        if (existing && (!isDeepStrictEqual(existing.content, change.content) || !isDeepStrictEqual(existing.links, change.links))) conflict('The parser output differs from its retained page revision.');
        return !existing;
      });
      if (missing.length) {
        const id = documentIdentity(['document-pages-command', ...missing.map(change => change.revisionId)]);
        const created = this.knowledge.commit({ id, causeId: attemptId, changes: missing });
        const remove = this.db.prepare("DELETE FROM knowledge_delivery WHERE task_id=? AND change_sequence=? AND state='pending'");
        // This task already observes its admitted mechanical output. Other tasks,
        // corrections and ordinary interpretation commits retain their review delivery.
        for (const sequence of new Set(created.map(record => record.changeSequence))) remove.run(claim.taskId, sequence);
      }
      return changes.map(change => ({ recordId: change.recordId, revisionId: change.revisionId }));
    })();
  }
  offer(taskId: string, revision: number, query?: RetrievalQuery, prepared?: KnowledgeCandidates): KnowledgeOffer {
    return this.db.transaction(() => {
      const task = this.work.task(taskId) ?? conflict('The task no longer exists.');
      if (task.intent !== 'run' || this.work.rebaseProgress(taskId, revision) !== task.revision) conflict('Task intent changed before context selection.');
      const previous = this.current(taskId) ?? null;
      const sourceRef = task.sourceCommandId ? this.db.prepare(`SELECT r.record_id AS recordId,r.revision_id AS revisionId FROM input_command c
        JOIN knowledge_revision r ON r.revision_id=c.source_revision_id WHERE c.command_id=?`).get(task.sourceCommandId) as { recordId: string; revisionId: string } | undefined : undefined;
      const source = sourceRef ? this.knowledge.inspect(sourceRef.recordId, sourceRef.revisionId) ?? null : null;
      const candidates = prepared ?? this.search.query({ ...query, text: query?.text ?? task.goal, taskId,
        directIds: [...new Set([...(query?.directIds ?? []), ...(previous?.records.map(record => record.recordId) ?? [])])] });
      if (prepared) {
        if (prepared.recall?.scope.taskId !== taskId || prepared.recall.freshness !== 'current') throw new CommandError('context_stale', 'Prepared recall belongs to another task or changed before offering.');
        const required = this.search.references(taskId, [...prepared.guidance, ...prepared.candidates].map(item => item.record.recordId));
        const supplied = new Map([...prepared.guidance, ...prepared.candidates].map(item => [item.record.recordId, item.record.revisionId]));
        const unread = this.unreadObligations(prepared);
        if (required.some(item => supplied.get(item.record.recordId) !== item.record.revisionId && (unread.get(item.record.recordId) !== item.record.revisionId || item.requiredBy.some(root => supplied.has(root))))) throw new CommandError('context_stale', 'Required guidance or qualifications need another recall page.');
      }
      const pending = this.db.prepare(`SELECT change_sequence AS sequence FROM knowledge_delivery WHERE task_id=? AND
        (change_sequence>? OR state='pending') AND change_sequence<=? ORDER BY change_sequence LIMIT 65`)
        .all(taskId, previous?.reviewedSequence ?? 0, candidates.memorySequence) as { sequence: number }[];
      const moreChanges = pending.length > 64;
      const changes = pending.slice(0, 64);
      // Old uncertainty must not fill the review page ahead of newly delivered controls.
      // Keep the latest unresolved judgment independently of the most recent activation.
      const unresolved = this.db.prepare(`SELECT DISTINCT r.change_sequence AS sequence FROM task_memory_review r
        JOIN knowledge_activation a ON a.activation_id=r.activation_id
        WHERE a.task_id=? AND r.disposition='uncertain' AND r.change_sequence<=?
        AND NOT EXISTS (SELECT 1 FROM task_memory_review newer JOIN knowledge_activation next ON next.activation_id=newer.activation_id
          WHERE next.task_id=a.task_id AND newer.change_sequence=r.change_sequence AND next.rowid>a.rowid)
        ORDER BY r.change_sequence LIMIT 64`).all(taskId, candidates.memorySequence) as { sequence: number }[];
      for (const item of unresolved) if (changes.length < 64 && !changes.some(change => change.sequence === item.sequence)) changes.push(item);
      changes.sort((a, b) => a.sequence - b.sequence);
      const offered = changes.map(({ sequence }) => ({ sequence, records: this.db.prepare('SELECT record_id AS recordId,revision_id AS revisionId FROM knowledge_change_record WHERE change_sequence=?').all(sequence) as { recordId: string; revisionId: string }[] }));
      const through = moreChanges ? pending[63]!.sequence : candidates.memorySequence;
      const offer: KnowledgeOffer = { id: randomUUID(), taskId, taskRevision: task.revision, goal: task.goal, source, candidates, previous, changes: offered, through, moreChanges };
      this.db.prepare('INSERT INTO knowledge_offer VALUES(?,?,?,?,?)').run(offer.id, taskId, task.revision, storeContextJson(this.db, 'offer', offer.id, JSON.stringify(offer)), new Date().toISOString());
      return offer;
    })();
  }
  offered(id: string): KnowledgeOffer {
    const stored = this.db.prepare('SELECT value FROM knowledge_offer WHERE offer_id=?').get(id) as { value: string } | undefined;
    if (!stored) return conflict('Unknown context offer.');
    const { inspectionExposure: _exposure, ...offer } = JSON.parse(readContextJson(this.db, stored.value)) as KnowledgeOffer & { inspectionExposure?: unknown };
    if (!offer.candidates) return conflict('This context offer was erased.');
    this.unreadObligations(offer.candidates);
    for (const record of [...[...offer.candidates.guidance, ...offer.candidates.candidates].map(item => item.record), ...(offer.previous?.records ?? []), ...(offer.previous?.evidence ?? [])]) {
      if (!this.knowledge.reference(record.recordId, record.revisionId)) return conflict('An offered source is no longer accessible.');
    }
    if (offer.source && !this.knowledge.reference(offer.source.recordId, offer.source.revisionId)) return conflict('The original request is no longer accessible.');
    return offer;
  }
  expose(claim: TaskClaim, value: unknown) {
    return this.db.transaction(() => {
      const task = this.work.task(claim.taskId);
      if (!task || task.intent !== 'run' || task.status !== 'running' || task.generation !== claim.generation || task.revision !== claim.revision) {
        return conflict('Task intent changed before retaining inspected context.');
      }
      const records = new Map<string, { recordId: string; revisionId?: string }>(), tasks = new Set<string>();
      const record = (recordId: unknown, revisionId?: unknown) => {
        if (typeof recordId !== 'string' || revisionId !== undefined && typeof revisionId !== 'string') return;
        const inspected = this.knowledge.reference(recordId, revisionId);
        if (inspected) records.set(`${inspected.recordId}:${revisionId ?? ''}`, { recordId: inspected.recordId,
          ...(typeof revisionId === 'string' ? { revisionId: inspected.revisionId } : {}) });
      };
      const relatedTask = (id: unknown) => { if (typeof id === 'string' && id !== task.id && this.work.task(id)) tasks.add(id); };
      const visit = (item: unknown, field?: string) => {
        if (Array.isArray(item)) { for (const entry of item) {
          if (field === 'distinctSourceIds' || field === 'triggerRecordIds') record(entry);
          else if (field === 'distinctTaskIds') relatedTask(entry);
          else visit(entry, field);
        } return; }
        if (!item || typeof item !== 'object') return;
        const entry = item as Record<string, unknown>;
        if (entry.recordId !== undefined) record(entry.recordId, entry.revisionId);
        relatedTask(entry.taskId); relatedTask(entry.sourceTaskId);
        if (field === 'task' || field === 'tasks') relatedTask(entry.id);
        for (const [key, child] of Object.entries(entry)) visit(child, key);
      };
      visit(value);
      if (!records.size && !tasks.size) return;
      const row = this.db.prepare('SELECT offer_id AS id,value FROM knowledge_offer WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(task.id) as { id: string; value: string } | undefined;
      if (!row) return conflict('The task has no retained context offer for inspected evidence.');
      const offer = JSON.parse(readContextJson(this.db, row.value)) as KnowledgeOffer & { inspectionExposure?: { records: { recordId: string; revisionId?: string }[]; taskIds: string[] } };
      if (!offer.candidates) return conflict('The task context was erased.');
      for (const ref of offer.inspectionExposure?.records ?? []) records.set(`${ref.recordId}:${ref.revisionId ?? ''}`, ref);
      for (const id of offer.inspectionExposure?.taskIds ?? []) tasks.add(id);
      offer.inspectionExposure = { records: [...records.values()], taskIds: [...tasks] };
      this.db.prepare('UPDATE knowledge_offer SET value=? WHERE offer_id=?').run(storeContextJson(this.db, 'offer', row.id, JSON.stringify(offer)), row.id);
      const remember = this.db.prepare('INSERT OR IGNORE INTO task_context_dependency(task_id,source_task_id) VALUES(?,?)');
      for (const id of tasks) remember.run(task.id, id);
    })();
  }
  accept(taskId: string, raw: unknown): KnowledgeActivation {
    if (!validate(raw)) throw new CommandError('invalid_input', 'Invalid knowledge selection or change review.');
    const decision = structuredClone(raw) as KnowledgeDecision;
    return this.db.transaction(() => {
      const prior = this.db.prepare('SELECT activation_id AS id,decision FROM knowledge_activation WHERE offer_id=?').get(decision.offerId) as { id: string; decision: string } | undefined;
      if (prior) {
        if (prior.decision !== JSON.stringify(decision)) conflict('This context offer already has another decision.');
        const activation = this.inspect(prior.id)!;
        if (activation.taskId !== taskId) return conflict('This context belongs to another task.');
        return activation;
      }
      const offer = this.offered(decision.offerId), task = this.work.task(offer.taskId)!;
      if (offer.taskId !== taskId) return conflict('This context belongs to another task.');
      if (task.intent !== 'run' || this.work.rebaseProgress(task.id, offer.taskRevision) !== task.revision) conflict('Task intent changed during context selection.');
      const available = new Map([...offer.candidates.guidance, ...offer.candidates.candidates].map(candidate => [candidate.record.recordId, candidate]));
      const selected = new Set(decision.selections.map(item => item.recordId)), excluded = new Set(decision.exclusions.map(item => item.recordId));
      if (selected.size !== decision.selections.length || excluded.size !== decision.exclusions.length || [...selected].some(id => excluded.has(id))) conflict('Each knowledge record needs one selection decision.');
      const eligible = new Set(this.search.references(task.id, [...selected]).filter(item => item.reasons.includes('direct')).map(item => item.record.recordId));
      for (const item of decision.selections) {
        const candidate = available.get(item.recordId), current = this.knowledge.reference(item.recordId);
        if (!candidate) return conflict(`Record ${item.recordId} is outside this offer's candidates. Select or exclude only candidates.guidance and candidates.candidates. The source owner request is already supplied. Offered records: ${JSON.stringify([...available.values()].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId })))}.`);
        if (candidate.record.revisionId !== item.revisionId || current?.revisionId !== item.revisionId || !eligible.has(item.recordId)) conflict('Selected knowledge changed or is unavailable.');
        if (current?.needsReview) conflict(`Record ${item.recordId} needs processing review and cannot be actionable context yet. Use inspect_knowledge_processing and inspect its original evidence. Exclude this stale interpretation, select its current original sources, then use revise_knowledge with the exact processing reviews to repair it.`);
      }
      if (decision.exclusions.some(item => !available.has(item.recordId))) conflict('An exclusion refers to knowledge outside this offer.');
      for (const candidate of available.values()) {
        const id = candidate.record.recordId;
        const required = candidate.reasons.includes('instruction') || candidate.reasons.includes('direct') || candidate.requiredBy.some(root => selected.has(root));
        if (required && !selected.has(id) && !excluded.has(id)) conflict(`Applicable guidance or its evidence ${id} was omitted. Select it or explain its exclusion.`);
      }
      const reviewed = new Set(decision.reviews.map(item => item.sequence));
      if (reviewed.size !== decision.reviews.length || reviewed.size !== offer.changes.length || offer.changes.some(change => !reviewed.has(change.sequence))) {
        conflict(`Review every offered change exactly once. Expected sequences ${JSON.stringify(offer.changes.map(change => change.sequence))}; received ${JSON.stringify(decision.reviews.map(review => review.sequence))}. Record changeSequence values are not review requests.`);
      }
      const id = randomUUID();
      this.db.prepare('INSERT INTO knowledge_activation VALUES(?,?,?,?,?,?,?)').run(id, offer.id, task.id, task.revision, offer.through, JSON.stringify(decision), new Date().toISOString());
      for (const selection of decision.selections) this.db.prepare('INSERT INTO activation_selection VALUES(?,?,?,?)').run(id, selection.recordId, selection.revisionId, selection.purpose);
      for (const review of decision.reviews) {
        this.db.prepare('INSERT INTO task_memory_review VALUES(?,?,?,?)').run(id, review.sequence, review.disposition, review.reason);
        // Reviewed ambiguity stays in the activation and the next offer. It is not a task control.
        this.db.prepare("UPDATE knowledge_delivery SET state='reviewed' WHERE task_id=? AND change_sequence=?").run(task.id, review.sequence);
      }
      this.db.prepare('INSERT INTO active_knowledge VALUES(?,?) ON CONFLICT(task_id) DO UPDATE SET activation_id=excluded.activation_id').run(task.id, id);
      return this.inspect(id)!;
    })();
  }
  inspect(id: string): KnowledgeActivation | undefined {
    const row = this.db.prepare('SELECT task_id AS taskId,task_revision AS taskRevision,reviewed_sequence AS reviewedSequence,decision FROM knowledge_activation WHERE activation_id=?').get(id) as { taskId: string; taskRevision: number; reviewedSequence: number; decision: string } | undefined;
    if (!row) return undefined;
    const decision = JSON.parse(row.decision) as KnowledgeDecision;
    const records = decision.selections.map(ref => this.knowledge.inspect(ref.recordId, ref.revisionId)).filter(record => record !== undefined);
    const evidence = [...new Map(records.flatMap(record => this.knowledge.lineage(record.recordId, record.revisionId)).filter(Boolean).map(source => [source.revisionId, source])).values()];
    const storedOffer = this.db.prepare('SELECT value FROM knowledge_offer WHERE offer_id=?').get(decision.offerId) as { value: string } | undefined;
    const offer = storedOffer ? JSON.parse(readContextJson(this.db, storedOffer.value)) as KnowledgeOffer : undefined;
    const goal = offer?.goal ?? '', citations = records.flatMap(record => record.links);
    const offeredPassages = new Map([...(offer?.candidates?.guidance ?? []), ...(offer?.candidates?.candidates ?? [])].map(candidate => [candidate.record.revisionId, candidate.passages ?? []]));
    const passages = [...new Map([...records, ...evidence].filter(record => record.kind === 'source').map(record => [record.revisionId, record])).values()]
      .flatMap(record => sourcePassages(record, goal, citations, offeredPassages.get(record.revisionId) ?? []));
    const recall = offer?.candidates?.recall;
    return { ...row, id, decision, records, evidence, passages, ...(recall ? { recall: { id: recall.id, gaps: recall.gaps, unreadDependencies: recall.unreadDependencies } } : {}), ready: records.length === decision.selections.length && !records.some(record => record.needsReview) };
  }
  changeEvidence(offerId: string) {
    const offer = this.offered(offerId);
    const supplied = new Set([...offer.candidates.guidance, ...offer.candidates.candidates].filter(item => item.record.content.kind === 'source' && item.record.content.text.length <= 6000).map(item => item.record.revisionId));
    const records = [...new Map(offer.changes.flatMap(change => change.records).filter(ref => !supplied.has(ref.revisionId)).map(ref => [ref.revisionId, ref])).values()];
    return { records: records.slice(0, 24).map(ref => {
      const record = this.knowledge.inspect(ref.recordId, ref.revisionId);
      if (!record || record.content.kind !== 'source') return record ?? { ...ref, unavailable: true };
      const text = record.content.text;
      let end = Math.min(text.length, 2000);
      if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end]!) && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
      return this.knowledge.inspectPassage(ref.recordId, ref.revisionId, 0, end);
    }), deferred: records.slice(24), qualification: 'Exact changed-source previews. Inspect nextOffset and deferred records when needed; previews do not establish relevance or new authority.' };
  }
  current(taskId: string) {
    const row = this.db.prepare('SELECT activation_id AS id FROM active_knowledge WHERE task_id=?').get(taskId) as { id: string } | undefined;
    return row ? this.inspect(row.id) : undefined;
  }
  assert(taskId: string, id: string) {
    const row = this.db.prepare(`SELECT a.activation_id AS id,a.task_revision AS taskRevision,a.reviewed_sequence AS reviewedSequence,a.decision
      FROM active_knowledge active JOIN knowledge_activation a ON a.activation_id=active.activation_id WHERE active.task_id=?`).get(taskId) as
      { id: string; taskRevision: number; reviewedSequence: number; decision: string } | undefined;
    const activation = row ? { ...row, decision: JSON.parse(row.decision) as KnowledgeDecision } : undefined, task = this.work.task(taskId);
    if (!activation || activation.id !== id || !task || this.work.rebaseProgress(taskId, activation.taskRevision) !== task.revision) return conflict('Knowledge context is unavailable or task intent changed.');
    const pending = this.db.prepare("SELECT 1 FROM knowledge_delivery WHERE task_id=? AND (change_sequence>? OR state='pending') LIMIT 1").get(taskId, activation.reviewedSequence);
    if (pending) conflict('New knowledge requires relevance review before this action.');
    const current = this.search.references(taskId, activation.decision.selections.map(record => record.recordId));
    const offer = this.offered(activation.decision.offerId);
    const unread = this.unreadObligations(offer.candidates);
    const reviewed = new Map([...offer.candidates.guidance, ...offer.candidates.candidates].map(item => [item.record.recordId, item.record.revisionId]));
    const selected = new Set(activation.decision.selections.map(record => record.recordId));
    const decided = new Set([...selected, ...activation.decision.exclusions.map(item => item.recordId)]);
    for (const item of current) {
      if (unread.get(item.record.recordId) === item.record.revisionId && !selected.has(item.record.recordId) && !item.requiredBy.some(id => selected.has(id))) continue;
      if ((item.reasons.includes('instruction') || item.requiredBy.some(id => selected.has(id))) &&
        (!decided.has(item.record.recordId) || reviewed.get(item.record.recordId) !== item.record.revisionId)) {
        conflict('Newly applicable guidance requires context review before dispatch.');
      }
    }
    const eligible = new Map(current.map(item => [item.record.recordId, item.record]));
    for (const record of activation.decision.selections) {
      const next = eligible.get(record.recordId);
      if (!next || next.revisionId !== record.revisionId || next.needsReview) conflict('Selected evidence changed before dispatch.');
    }
  }
}

export type ContextMethod = keyof KnowledgeContext;
export type ContextRequest = { [K in ContextMethod]: { method: K; args: Parameters<KnowledgeContext[K]> } }[ContextMethod];
export function executeContext(store: KnowledgeContext, request: ContextRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
