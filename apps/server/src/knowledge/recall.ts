import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeCandidate, KnowledgeCandidates, RecallBudget, RecallFacetRequest, RecallReceipt, RecallScope, RetrievalQuery, RecallRef } from '../../../../packages/protocol/src/retrieval.ts';
import type { Persistence } from '../persistence.ts';
import type { SemanticIndex } from './indexer.ts';
import { retrievalPolicy } from './search.ts';

export const recallPolicy = {
  focused: { maximumQueries: 12, maximumRounds: 4, maximumCandidates: 48, maximumHydratedBytes: 2_000_000, maximumInputTokens: 8000, maximumElapsedMs: 15_000 },
  expanded: { maximumQueries: 24, maximumRounds: 6, maximumCandidates: 128, maximumHydratedBytes: 8_000_000, maximumInputTokens: 8000, maximumElapsedMs: 30_000 },
} satisfies Record<string, RecallBudget>;

type Store = Pick<Persistence, 'search' | 'recall'>;
type Semantic = Pick<SemanticIndex, 'query'>;
export type RecallRequest = { question: string; scope: RecallScope; existing?: RecallRef[]; budget?: Partial<RecallBudget>; localContext?: boolean;
  facets?: RecallFacetRequest[]; useBriefs?: boolean; topic?: string };
const ref = (item: KnowledgeCandidate) => ({ recordId: item.record.recordId, revisionId: item.record.revisionId });
const identity = (item: RecallRef) => `${item.recordId}:${item.revisionId}`;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const normalized = (text: string) => text.trim().toLocaleLowerCase();
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let stop: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => { stop = () => reject(signal.reason); signal.addEventListener('abort', stop, { once: true }); });
  try { return await Promise.race([promise, aborted]); }
  finally { signal.removeEventListener('abort', stop); }
}

/** Adapt the existing hybrid index without adding another model or changing source authority. */
export class AdaptiveRecall {
  private cache = new Map<string, { result: KnowledgeCandidates; sequence: number }>();
  constructor(private readonly store: Store, private readonly semantic?: Semantic) {}

  clear() { this.cache.clear(); }

  prepare(request: RecallRequest, signal: AbortSignal) { return this.retrieve(request, undefined, signal); }

  async expand(receipt: RecallReceipt, facets: RecallFacetRequest[], signal: AbortSignal, options: { useBriefs?: boolean; topic?: string } = {}) {
    const current = await this.store.recall('inspect', receipt.id);
    if (!current || JSON.stringify(current.scope) !== JSON.stringify(receipt.scope)) return invalid('The recall receipt is unavailable.');
    return this.retrieve({ question: receipt.facets[0]?.query ?? '', scope: current.scope,
      facets, budget: current.budget, existing: current.evidence.filter(item => item.freshness === 'current').map(({ recordId, revisionId }) => ({ recordId, revisionId })), ...options }, current, signal);
  }

  private async retrieve(request: RecallRequest, previous: RecallReceipt | undefined, ownerSignal: AbortSignal): Promise<KnowledgeCandidates> {
    ownerSignal.throwIfAborted();
    if (typeof request.question !== 'string' || request.question.length > 64_000) invalid('Invalid recall question.');
    const facets = request.facets ?? [{ id: 'question', query: request.question }];
    if (!Array.isArray(facets) || !facets.length || facets.length > 8 || new Set(facets.map(item => item.id)).size !== facets.length || facets.some(item =>
      !item || typeof item.id !== 'string' || !item.id || item.id.length > 100 || typeof item.query !== 'string' || item.query.length > 64_000 ||
      item.aliases !== undefined && (!Array.isArray(item.aliases) || item.aliases.length > 4 || item.aliases.some(alias => typeof alias !== 'string' || !alias || alias.length > 1000)) ||
      item.directIds !== undefined && (!Array.isArray(item.directIds) || item.directIds.length > 128 || item.directIds.some(id => typeof id !== 'string')))) invalid('Batch up to eight distinct evidence requests with bounded aliases.');
    for (const facet of facets) {
      for (const value of [facet.capturedAfter, facet.capturedBefore]) if (value !== undefined && (typeof value !== 'string' || value.length > 64 || !Number.isFinite(Date.parse(value)))) invalid('Invalid capture-time bound.');
      if (facet.capturedAfter && facet.capturedBefore && Date.parse(facet.capturedAfter) >= Date.parse(facet.capturedBefore)) invalid('The capture-time window must have a positive duration.');
    }
    const budget = { ...(facets.length > 1 ? recallPolicy.expanded : recallPolicy.focused), ...request.budget };
    if (Object.entries(budget).some(([name, value]) => !Number.isSafeInteger(value) || value < 1 || value > ({ maximumQueries: 64, maximumRounds: 12, maximumCandidates: 512,
      maximumHydratedBytes: 32_000_000, maximumInputTokens: 32_000, maximumElapsedMs: 60_000 } as Record<string, number>)[name]!)) invalid('Invalid recall budget.');
    const deadline = AbortSignal.timeout(Math.max(1, budget.maximumElapsedMs - (previous?.spent.elapsedMs ?? 0)));
    const signal = AbortSignal.any([ownerSignal, deadline]);
    const started = Date.now(), sequence = await this.store.search('synchronize');
    const spent = { queries: previous?.spent.queries ?? 0, rounds: (previous?.spent.rounds ?? 0) + 1, candidates: previous?.spent.candidates ?? 0,
      hydratedBytes: previous?.spent.hydratedBytes ?? 0, preparedBytes: 0, estimatedInputTokens: previous?.spent.estimatedInputTokens ?? 0, elapsedMs: previous?.spent.elapsedMs ?? 0 };
    const gaps: RecallReceipt['gaps'] = [];
    const currentSource = await this.store.recall('requestSource', request.scope);
    const evidence = new Map<string, KnowledgeCandidate>();
    const facetEvidence = new Map<string, RecallRef[]>();
    let coverage: KnowledgeCandidates['coverage'] = { lexicalVersion: 'typed-record-v1', lexicalSequence: sequence, eligible: 0, embedded: 0, generation: null, missingDirectIds: [], limited: false };
    let stopped = false, reused = new Set<string>();
    let briefIds: string[] = [];
    const existing = [...(request.existing ?? [])];
    // Briefs supply navigation references only. Every referenced revision is retrieved again.
    if (request.useBriefs && request.topic) {
      const briefs = (await this.store.recall('briefs', request.topic)).filter(item => item.freshness === 'current');
      briefIds = briefs.map(item => item.id);
      existing.push(...briefs.flatMap(item => item.dependencies));
    }
    const local = Boolean(request.localContext && !previous && !request.facets);
    const searches = [0, 1, 2, 3, 4].flatMap(ordinal => facets.flatMap(facet => {
      const text = [facet.query, ...(facet.aliases ?? [])][ordinal];
      return text === undefined ? [] : [{ facet, text: local ? '' : text }];
    }));
    // All facet lookups share one round and one deduplication pass. Provider query sharing
    // and its successful vector cache prevent repeated embedding requests.
    try { for (const { facet, text } of searches) {
      signal.throwIfAborted();
      if (spent.queries >= budget.maximumQueries || spent.rounds > budget.maximumRounds || spent.hydratedBytes >= budget.maximumHydratedBytes ||
        spent.candidates >= budget.maximumCandidates ||
        spent.elapsedMs + Date.now() - started >= budget.maximumElapsedMs) { stopped = true; break; }
      const directIds = [...new Set([...(facet.directIds ?? []), ...existing.map(item => item.recordId)])];
      const query: RetrievalQuery = { text, ...request.scope, capturedAfter: facet.capturedAfter, capturedBefore: facet.capturedBefore, ...(facet.at ? { at: facet.at } : {}), directIds,
        hydrationBudgetBytes: Math.max(0, budget.maximumHydratedBytes - spent.hydratedBytes),
        maximumHydratedRecords: Math.max(0, budget.maximumCandidates - spent.candidates),
        policy: { ...retrievalPolicy, lexical: 12, semantic: 12, experiences: 4, related: 16, expansion: 'relationships' } };
      spent.queries++;
      const semanticQuery = this.semantic && !local && text.trim() ? await abortable(this.semantic.query(query, signal), signal) : query;
      signal.throwIfAborted();
      const cacheKey = JSON.stringify([query, semanticQuery.embedding?.generation ?? null]);
      let result: KnowledgeCandidates;
      let cacheHit = false;
      let cached = this.cache.get(cacheKey);
      if (cached) {
        const prior = [...cached.result.guidance, ...cached.result.candidates];
        const fresh = await this.store.search('references', request.scope.taskId ?? '', prior.map(item => item.record.recordId), request.scope.application);
        const exact = new Map(fresh.map(item => [item.record.recordId, item.record.revisionId]));
        if (prior.some(item => exact.get(item.record.recordId) !== item.record.revisionId)) { this.cache.delete(cacheKey); cached = undefined; }
      }
      if (cached && cached.sequence === sequence && !semanticQuery.semanticError) {
        result = cached.result;
        cacheHit = true;
        for (const item of [...result.guidance, ...result.candidates]) reused.add(identity(ref(item)));
      } else {
        result = await abortable(this.store.search('query', semanticQuery), signal);
        if (!semanticQuery.semanticError) {
          this.cache.set(cacheKey, { result, sequence: result.memorySequence });
          while (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value!);
        }
      }
      const candidates = [...result.guidance, ...result.candidates].filter(item => item.record.recordId !== currentSource?.recordId || item.reasons.includes('instruction') || item.requiredBy.length);
      spent.candidates += candidates.filter(item => !evidence.has(identity(ref(item))) && !previous?.evidence.some(prior => identity(prior) === identity(ref(item)))).length;
      if (!cacheHit) spent.hydratedBytes += result.coverage.hydratedBytes ?? bytes(candidates);
      coverage = { ...result.coverage, eligible: Math.max(coverage.eligible, result.coverage.eligible), embedded: Math.max(coverage.embedded, result.coverage.embedded),
        limited: coverage.limited || result.coverage.limited, missingDirectIds: [...new Set([...coverage.missingDirectIds, ...result.coverage.missingDirectIds])],
        hydrationOmissions: [...(coverage.hydrationOmissions ?? []), ...(result.coverage.hydrationOmissions ?? [])] };
      const refs = facetEvidence.get(facet.id) ?? [];
      for (const candidate of candidates) {
        const key = identity(ref(candidate)), prior = evidence.get(key);
        if (prior) {
          prior.reasons = [...new Set([...prior.reasons, ...candidate.reasons])];
          prior.requiredBy = [...new Set([...prior.requiredBy, ...candidate.requiredBy])];
          const passages = [...(prior.passages ?? [])];
          for (const passage of candidate.passages ?? []) if (!passages.some(item => item.start === passage.start && item.end === passage.end)) passages.push(passage);
          prior.passages = passages;
        } else evidence.set(key, structuredClone(candidate));
        if (!candidate.reasons.every(reason => ['instruction', 'direct'].includes(reason)) || candidate.reasons.includes('direct') && facet.directIds?.includes(candidate.record.recordId)) refs.push(ref(candidate));
      }
      facetEvidence.set(facet.id, [...new Map(refs.map(item => [identity(item), item])).values()]);
      if (result.coverage.semanticError) gaps.push({ kind: 'semantic-unavailable', facetId: facet.id, message: result.coverage.semanticError });
    } } catch (error) {
      ownerSignal.throwIfAborted();
      if (!deadline.aborted) throw error;
      stopped = true;
      gaps.push({ kind: 'budget', message: 'The recall deadline expired. The interrupted lookup is not evidence that the requested fact is absent.' });
    }
    const all = [...evidence.values()];
    for (const omission of coverage.hydrationOmissions ?? []) {
      stopped = true;
      gaps.push({ kind: omission.requiredBy.length || omission.reasons.some(reason => ['direct', 'instruction'].includes(reason)) ? 'required-evidence' : 'budget',
        message: 'The hydration budget left this exact revision unread. Retrieve a bounded passage before relying on it or its dependent claims.', references: [{ recordId: omission.recordId, revisionId: omission.revisionId }] });
    }
    const mandatory = new Set(all.filter(item => item.reasons.includes('instruction') || item.reasons.includes('direct') || item.requiredBy.length).map(item => item.record.recordId));
    // A selected interpretation keeps its complete evidence and qualifications as one unit.
    const selected: KnowledgeCandidate[] = [], omitted: RecallRef[] = [];
    const previousRefs = new Set(previous?.evidence.map(identity) ?? []);
    const inputTarget = !previous && facets.length === 1 ? Math.min(budget.maximumInputTokens, local ? 500 : 3000) : budget.maximumInputTokens;
    const rank = all.sort((a, b) => Number(mandatory.has(b.record.recordId)) - Number(mandatory.has(a.record.recordId)) || b.rankScore - a.rankScore);
    for (const candidate of rank) {
      const compact = this.compact(candidate);
      const tokens = previousRefs.has(identity(ref(candidate))) ? 0 : Math.ceil(bytes(compact) / 4);
      if (selected.length >= budget.maximumCandidates || spent.estimatedInputTokens + tokens > inputTarget) {
        omitted.push(ref(candidate));
        if (mandatory.has(candidate.record.recordId)) gaps.push({ kind: 'required-evidence', message: 'Required guidance or a qualification needs another bounded page before relying on this evidence.', references: [ref(candidate)] });
        stopped = true; continue;
      }
      selected.push(compact); spent.estimatedInputTokens += tokens;
    }
    // Do not offer a generalization while dropping one of its required corrections.
    const omittedIds = new Set(omitted.map(item => item.recordId));
    const unreadRequiredRoots = new Set((coverage.hydrationOmissions ?? []).flatMap(item => item.requiredBy));
    for (let i = selected.length - 1; i >= 0; i--) if (unreadRequiredRoots.has(selected[i]!.record.recordId) || all.some(item => omittedIds.has(item.record.recordId) && item.requiredBy.includes(selected[i]!.record.recordId))) {
      const withheld = selected[i]!;
      omitted.push(ref(withheld)); selected.splice(i, 1);
      if (mandatory.has(withheld.record.recordId)) gaps.push({ kind: 'required-evidence',
        message: 'This record was withheld because required evidence did not fit. Inspect the missing context before using it.', references: [ref(withheld)] });
    }
    const selectedRefs = new Set(selected.map(item => identity(ref(item))));
    if (stopped) gaps.push({ kind: 'budget', message: 'The bounded recall budget stopped retrieval. Additional facets or passages remain unchecked.', references: omitted });
    if (!local && (!coverage.generation || coverage.embedded < coverage.eligible)) gaps.push({ kind: 'unindexed', message: `${coverage.eligible - coverage.embedded} eligible records lack complete semantic coverage. Lexical search remains available.` });
    if (coverage.missingDirectIds.length) gaps.push({ kind: 'required-evidence', message: 'Requested references were unavailable in the current scope.', references: existing.filter(item => coverage.missingDirectIds.includes(item.recordId)) });
    const resultFacets = facets.map(facet => {
      const refs = (facetEvidence.get(facet.id) ?? []).filter(item => selectedRefs.has(identity(item)));
      gaps.push({ kind: refs.length ? 'unresolved' : 'not-found', facetId: facet.id, message: refs.length ? 'Retrieved passages still need the acting model to check their support and conflicts.' : 'This bounded search found no supporting passage for this facet.' });
      return { id: facet.id, query: facet.query, capturedAfter: facet.capturedAfter, capturedBefore: facet.capturedBefore, ...(facet.at ? { at: facet.at } : {}), status: refs.length ? 'unresolved' as const : 'not-found' as const, evidence: refs };
    });
    const observed = new Set([...all.map(item => identity(ref(item))), ...(coverage.hydrationOmissions ?? []).map(identity)]);
    const unreadDependencies = [...new Map(gaps.filter(gap => gap.kind === 'required-evidence').flatMap(gap => gap.references ?? [])
      .filter(item => observed.has(identity(item)) && !selectedRefs.has(identity(item))).map(item => [identity(item), item])).values()];
    spent.preparedBytes = bytes(selected);
    spent.elapsedMs += Date.now() - started;
    const receipt: RecallReceipt = { id: randomUUID(), ...(previous ? { parentId: previous.id } : {}), scope: request.scope, createdAt: new Date().toISOString(), checkedAt: new Date().toISOString(),
      memorySequence: coverage.lexicalSequence, mode: local ? 'local' : previous || facets.length > 1 ? 'expanded' : 'focused', facets: resultFacets,
      evidence: selected.map(item => ({ ...ref(item), kind: item.record.kind, reasons: item.reasons, requiredBy: item.requiredBy,
        passages: (item.passages ?? []).map(({ start, end, totalLength, offsetUnit }) => ({ start, end, totalLength, offsetUnit })),
        capturedAt: item.record.recordedAt, ...(item.record.content.kind === 'source' && item.record.content.occurredAt ? { occurredAt: item.record.content.occurredAt } : {}), revisedAt: item.record.recordedAt, validFrom: item.record.validFrom, validUntil: item.record.validUntil,
        state: 'retrieved', freshness: 'current', ...(reused.has(identity(ref(item))) ? { reused: true } : {}) })),
      ...(unreadDependencies.length ? { unreadDependencies } : {}),
      budget, spent, coverage: { eligible: coverage.eligible, embedded: coverage.embedded, generation: coverage.generation, lexicalSequence: coverage.lexicalSequence,
        retrieved: selected.length, inspected: 0, used: 0, exhaustive: false }, gaps, stopReason: stopped ? 'budget' : local ? 'local-context' : previous ? 'needs-evidence' : 'initial-context', freshness: 'current', ...(briefIds.length ? { briefIds } : {}) };
    ownerSignal.throwIfAborted();
    const saved = await this.store.recall('save', receipt);
    if (request.useBriefs && request.topic && facets.length > 1 && saved.freshness === 'current') {
      const passages = selected.filter(item => item.record.kind === 'source').flatMap(item => item.passages ?? []).slice(0, 16);
      const bounded = passages.filter((_, index) => passages.slice(0, index + 1).reduce((sum, item) => sum + item.text.length, 0) <= 16_000);
      const dependencies = selected.slice(0, 32).map(ref), members = new Set(dependencies.map(identity));
      const supported = bounded.filter(item => members.has(identity(item)));
      if (supported.length) await this.store.recall('maintainBrief', request.topic, dependencies, supported,
        saved.gaps.filter(item => ['unresolved', 'not-found'].includes(item.kind)).map(item => item.message), currentSource ? [currentSource] : []);
    }
    return { memorySequence: coverage.lexicalSequence, policy: { ...retrievalPolicy, version: 'adaptive-v1' }, guidance: selected.filter(item => item.reasons.includes('instruction')),
      candidates: selected.filter(item => !item.reasons.includes('instruction')), coverage: { ...coverage, limited: coverage.limited || stopped }, recall: saved };
  }

  private compact(candidate: KnowledgeCandidate): KnowledgeCandidate {
    if (candidate.record.content.kind !== 'source') return candidate;
    return { ...candidate, record: { ...candidate.record, content: { ...candidate.record.content, text: '' },
      ...{ sourceTextOmitted: true } }, passages: candidate.passages ?? [] };
  }
}

const services = new WeakMap<Store, AdaptiveRecall>();
export function adaptiveRecall(store: Store, semantic?: Semantic) {
  let service = services.get(store);
  if (!service) { service = new AdaptiveRecall(store, semantic); services.set(store, service); }
  return service;
}

/** Skip only a self-contained acknowledgment in an already available exchange. Tools remain available. */
export function usesLocalConversationContext(text: string, hasRecentExchange: boolean) {
  return hasRecentExchange && /^(?:ok(?:ay)?|thanks|thank you|got it|understood|sounds good|yes|no)[.!\s]*$/i.test(normalized(text));
}

export function clearRecallCache(store: Store) { services.get(store)?.clear(); }
