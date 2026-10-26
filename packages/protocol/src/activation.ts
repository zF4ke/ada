import type { KnowledgeRevision } from './knowledge.ts';
import type { KnowledgeCandidates } from './retrieval.ts';
import type { RecallReceipt } from './retrieval.ts';

export type KnowledgeOffer = {
  id: string; taskId: string; taskRevision: number; goal: string; through: number;
  source: KnowledgeRevision | null; candidates: KnowledgeCandidates; previous: KnowledgeActivation | null;
  changes: { sequence: number; records: { recordId: string; revisionId: string }[] }[]; moreChanges: boolean;
};
export type KnowledgeDecision = {
  offerId: string;
  selections: { recordId: string; revisionId: string; purpose: string }[];
  exclusions: { recordId: string; reason: string }[];
  reviews: { sequence: number; disposition: 'applicable' | 'irrelevant' | 'uncertain'; reason: string }[];
  gaps: string[];
};
export type KnowledgeActivation = {
  id: string; taskId: string; taskRevision: number; reviewedSequence: number; decision: KnowledgeDecision;
  records: KnowledgeRevision[]; evidence: KnowledgeRevision[]; ready: boolean;
  passages?: import('./retrieval.ts').KnowledgePassage[];
  recall?: Pick<RecallReceipt, 'id' | 'gaps' | 'unreadDependencies'>;
};
