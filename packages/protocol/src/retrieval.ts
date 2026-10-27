import type { KnowledgeRevision } from './knowledge.ts';
export type IndexState = { generation: string; segments: number; indexed: number; running: boolean; error?: string;
  errors: { attemptId: string; error: string }[]; sources: { revisionId: string; error: string }[]; queryErrors: { inputHash: string; error: string }[] };

export type RetrievalPolicy = { version: string; lexical: number; semantic: number; experiences: number; related: number; rankOffset: number;
  expansion?: 'evidence' | 'relationships' | 'experiences'; maximumRepresentativesPerLineage?: number };
export type CaptureWindow = { capturedAfter?: string; capturedBefore?: string };
export type RetrievalQuery = CaptureWindow & { text: string; at?: string; taskId?: string; application?: string; directIds?: string[];
  hydrationBudgetBytes?: number;
  maximumHydratedRecords?: number;
  semanticError?: string;
  embedding?: { generation: string; vector: number[]; vectors?: never } | { generation: string; vectors: number[][]; vector?: never }; policy?: RetrievalPolicy };
export type KnowledgeCandidate = {
  record: KnowledgeRevision; reasons: ('direct' | 'instruction' | 'lexical' | 'semantic' | 'experience' | 'related')[];
  rankScore: number; requiredBy: string[]; lineage: { recordId: string; revisionId: string }[];
  passages?: KnowledgePassage[];
};
export type KnowledgePassage = { recordId: string; revisionId: string; start: number; end: number; text: string; totalLength: number; complete: boolean; offsetUnit: 'utf16' };
export type KnowledgeCandidates = {
  recall?: RecallReceipt;
  memorySequence: number; policy: RetrievalPolicy; guidance: KnowledgeCandidate[]; candidates: KnowledgeCandidate[];
  coverage: { lexicalVersion: string; lexicalSequence: number; eligible: number; embedded: number; generation: string | null; missingDirectIds: string[]; limited: boolean; semanticError?: string; lineageFiltered?: number;
    hydratedBytes?: number; hydrationOmissions?: (RecallRef & { requiredBy: string[]; reasons: KnowledgeCandidate['reasons'] })[] };
};

export type RecallRef = { recordId: string; revisionId: string };
export type RecallScope = { commandId?: string; taskId?: string; application?: string };
export type RecallBudget = { maximumQueries: number; maximumRounds: number; maximumCandidates: number; maximumHydratedBytes: number; maximumInputTokens: number; maximumElapsedMs: number };
export type RecallFacetRequest = CaptureWindow & { id: string; query: string; aliases?: string[]; directIds?: string[]; at?: string };
export type RecallFacet = CaptureWindow & { id: string; query: string; at?: string; status: 'supported' | 'inferred' | 'unresolved' | 'not-found'; evidence: RecallRef[]; reason?: string };
export type RecallEvidence = RecallRef & { kind: KnowledgeRevision['kind']; reasons: KnowledgeCandidate['reasons']; requiredBy: string[];
  passages: { start: number; end: number; totalLength: number; offsetUnit: 'utf16' }[];
  occurredAt?: string; capturedAt: string; revisedAt: string; validFrom?: string | null; validUntil?: string | null;
  state: 'retrieved' | 'inspected' | 'used'; freshness: 'current' | 'changed' | 'erased'; reused?: boolean;
  delivered?: boolean; deliveredPassages?: { start: number; end: number }[] };
export type RecallReceipt = {
  id: string; parentId?: string; scope: RecallScope; createdAt: string; checkedAt: string; memorySequence: number;
  mode: 'local' | 'focused' | 'expanded'; facets: RecallFacet[]; evidence: RecallEvidence[];
  unreadDependencies?: RecallRef[];
  budget: RecallBudget; spent: { queries: number; rounds: number; candidates: number; hydratedBytes: number; preparedBytes?: number; estimatedInputTokens: number; elapsedMs: number; embeddingRequests?: number };
  coverage: { eligible: number; embedded: number; generation: string | null; lexicalSequence: number; retrieved: number; inspected: number; used: number; exhaustive: false };
  gaps: { kind: 'semantic-unavailable' | 'unindexed' | 'budget' | 'not-found' | 'unresolved' | 'changed' | 'erased' | 'required-evidence' | 'scope'; message: string; facetId?: string; references?: RecallRef[] }[];
  stopReason: 'initial-context' | 'local-context' | 'evidence-found' | 'needs-evidence' | 'budget' | 'cancelled' | 'stale';
  freshness: 'current' | 'changed' | 'erased'; briefIds?: string[]; deliveryTracked?: boolean;
};
export type RecallReceiptPage = { items: RecallReceipt[]; nextCursor: number | null };
export type RecallUse = { receiptId: string; used: RecallRef[]; facets?: { id: string; status: RecallFacet['status']; evidence: RecallRef[]; reason?: string }[] };
export type RecallTopicBrief = { id: string; topic: string; createdAt: string; dependencies: RecallRef[]; provenance?: RecallRef[]; passages: KnowledgePassage[]; unresolved: string[]; freshness: 'current' | 'changed' | 'erased' };
