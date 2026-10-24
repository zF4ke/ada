export type KnowledgeKind = 'source' | 'statement' | 'relationship' | 'experience' | 'asset' | 'group';
export type KnowledgeScope = { mode: 'global' | 'contextual' | 'unknown'; basis: 'explicit' | 'inferred'; description: string; entities: string[];
  targets?: { taskIds?: string[]; applications?: string[] } };
export type KnowledgeLink = {
  recordId: string; revisionId?: string;
  role: 'derived_from' | 'supports' | 'challenges' | 'supersedes' | 'qualifies' | 'participant' | 'choice' | 'outcome' | 'feedback' | 'member' | 'related';
  span?: { start: number; end: number; quote: string };
};
export type KnowledgeContent =
  { kind: 'statement'; mode: 'assertion' | 'instruction' | 'preference' | 'inference'; text: string; uncertainty: 'asserted' | 'tentative' | 'unknown'; scope: KnowledgeScope } |
  { kind: 'relationship'; relation: string; description: string; state: 'proposed' | 'supported' | 'disputed'; scope: KnowledgeScope } |
  { kind: 'experience'; taskId: string; summary: string; attempts: string[]; attribution: 'unassessed' | 'unresolved' | 'supported' | 'challenged' } |
  { kind: 'asset'; name: string; mediaType: string; hash: string; bytes: number; purpose: string } |
  { kind: 'group'; name: string; purpose: string; abilityEvidence: 'unassessed' | 'observed' };
export type SourceContent = { kind: 'source'; text: string; origin: 'owner' | 'import' | 'observation'; author?: string; occurredAt?: string; external?: { namespace: string; id: string }; attachments?: import('./attachments.ts').Attachment[] };
export type KnowledgeRevision = {
  recordId: string; revisionId: string; number: number; baseRevisionId: string | null; changeSequence: number;
  kind: KnowledgeKind; current: boolean; origin: 'owner' | 'import' | 'observation' | 'inference';
  recordedAt: string; validFrom: string | null; validUntil: string | null;
  content: KnowledgeContent | SourceContent; links: KnowledgeLink[]; needsReview: boolean;
  status?: 'current' | 'proposed' | 'disputed' | 'superseded' | 'deleted';
};
export type KnowledgeChange = { recordId: string; revisionId: string; baseRevisionId: string | null; content: KnowledgeContent; links: KnowledgeLink[]; validFrom?: string; validUntil?: string; status?: 'current' | 'superseded' };
export type KnowledgeBatch = { id: string; causeId: string; changes: KnowledgeChange[] };
export type KnowledgeReference = { recordId: string; revisionId: string; kind: KnowledgeKind; label: string };
export type KnowledgeHistory = { revisions: KnowledgeRevision[]; nextCursor: number | null };
export type KnowledgeUsage = { ownerTasks: number; reviewTasks: number; recent: {
  taskId: string; goal: string; status: string; revisionId: string; purpose: string; selectedAt: string;
}[] };
export type KnowledgeProcessing = { revisionId: string; input: { status: string; error?: string } | null;
  usage?: KnowledgeUsage;
  reviews: { reason: string; state: string; error: string | null }[];
  search: { lexical: boolean; generation: string | null; projected: boolean; segments: number; indexed: number; errors: string[] } };
export type InputKnowledge = { source: KnowledgeRevision; interpretations: KnowledgeRevision[]; references?: KnowledgeReference[]; handling: string; error?: string };
export type KnowledgeNeighborhood = { focus: KnowledgeRevision; nodes: (KnowledgeReference & { current: boolean; needsReview: boolean })[];
  edges: { id: number; from: string; to: string; role: KnowledgeLink['role'] }[]; nextCursor: number | null };
export function knowledgeLabel(content: KnowledgeContent | SourceContent): string {
  const label = content.kind === 'source' || content.kind === 'statement' ? content.text : content.kind === 'relationship' ? content.relation : content.kind === 'experience' ? content.summary : content.name;
  return label.length > 140 ? `${label.slice(0, 140)}…` : label;
}

export type KnowledgeSummary = Pick<KnowledgeRevision, 'recordId' | 'revisionId' | 'kind' | 'status' | 'needsReview'> & { label: string };
export type KnowledgeGraphPage = { records: KnowledgeSummary[]; nextCursor: number | null };
export type KnowledgeAbility = { group: KnowledgeRevision; evidence: { record: KnowledgeSummary; role: KnowledgeLink['role'];
  attribution: string | null; outcome: { status: string; summary: string; origin: string } | null }[];
  overlappingGroups: KnowledgeSummary[]; nextCursor: number | null; qualification: string };
