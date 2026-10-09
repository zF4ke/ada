import type { KnowledgeRevision } from './knowledge.ts';
export type IndexState = { generation: string; segments: number; indexed: number; running: boolean; error?: string;
  errors: { attemptId: string; error: string }[]; sources: { revisionId: string; error: string }[]; queryErrors: { inputHash: string; error: string }[] };

export type RetrievalPolicy = { version: string; lexical: number; semantic: number; experiences: number; related: number; rankOffset: number;
  expansion?: 'evidence' | 'relationships' | 'experiences'; maximumRepresentativesPerLineage?: number };
export type RetrievalQuery = { text: string; at?: string; taskId?: string; application?: string; directIds?: string[];
  semanticError?: string;
  embedding?: { generation: string; vector: number[]; vectors?: never } | { generation: string; vectors: number[][]; vector?: never }; policy?: RetrievalPolicy };
export type KnowledgeCandidate = {
  record: KnowledgeRevision; reasons: ('direct' | 'instruction' | 'lexical' | 'semantic' | 'experience' | 'related')[];
  rankScore: number; requiredBy: string[]; lineage: { recordId: string; revisionId: string }[];
  passages?: KnowledgePassage[];
};
export type KnowledgePassage = { recordId: string; revisionId: string; start: number; end: number; text: string; totalLength: number; complete: boolean; offsetUnit: 'utf16' };
export type KnowledgeCandidates = {
  memorySequence: number; policy: RetrievalPolicy; guidance: KnowledgeCandidate[]; candidates: KnowledgeCandidate[];
  coverage: { lexicalVersion: string; lexicalSequence: number; eligible: number; embedded: number; generation: string | null; missingDirectIds: string[]; limited: boolean; semanticError?: string; lineageFiltered?: number };
};
