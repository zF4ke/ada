import { recallFacetsSchema } from './recall-schema.ts';
import type { ToolSchema } from '../models/request.ts';
import { knowledgeDecisionSchema } from './activation.ts';
import { knowledgeRevisionSchema } from './content.ts';
import { consolidationSchema } from './consolidation.ts';
import { memoryInsightSchema } from './insights.ts';
import type { KnowledgeOffer } from '../../../../packages/protocol/src/activation.ts';

export const consolidationTool: ToolSchema = { type: 'function', function: {
  name: 'consolidate_knowledge', description: 'Merge redundant statement or relationship interpretations with the same scope, authority, uncertainty and validity, or undo a merge. Relationships also need the same relation, evidence state and exact participants. Preserves original evidence, qualifications and revision history. Inspect each meaning and direction first. Call alone after context selection.', parameters: consolidationSchema,
} };
export const memoryInsightTool: ToolSchema = { type: 'function', function: {
  name: 'report_memory_insight', description: 'Tell the owner about a material contradiction, useful connection, or question found during this memory review. Cite exact current selected evidence and actual trigger record IDs. Preserve uncertainty and scope. Routine processing, speculative filler and repeated findings stay silent. Call alone after context selection.', parameters: memoryInsightSchema,
} };

export const knowledgeTools: ToolSchema[] = [
  { type: 'function', function: { name: 'inspect_knowledge_processing', description: 'Page pending intake digestion and changed-evidence reviews. Inspect original records before proposing revisions. Pass the last cursor for the next page; an empty page ends the scan. Reading does not clear reviews or strengthen knowledge. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { after: { type: 'integer', minimum: 0 } }, required: [] } } },
  { type: 'function', function: { name: 'inspect_knowledge_evidence', description: 'Read supporting, challenging and feedback provenance without counting copied interpretations as new sources. These are evidence identities, not a confidence or competence score. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' } }, required: ['recordId'] } } },
  { type: 'function', function: { name: 'inspect_task_experience', description: 'Inspect actual task observations and the context available at dispatch. Exposure is not approval or causal credit. Read pages with nextCursor before claiming complete history. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { taskId: { type: 'string' }, after: { type: 'integer', minimum: 0 } }, required: ['taskId'] } } },
  { type: 'function', function: { name: 'select_knowledge', description: 'Commit selection for the current knowledge offer. Explain exclusions of guidance and required evidence. Review every offered change. Use uncertain when its effect is unresolved. Call alone before acting.', parameters: knowledgeDecisionSchema } },
  { type: 'function', function: { name: 'search_knowledge', description: 'Expand unresolved memory facets in a single batch. Supply the current receiptId to carry cumulative budgets and checked evidence. Current selections remain direct references. A bounded search never proves exhaustive relevance. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { receiptId: { type: 'string' }, facets: recallFacetsSchema,
      topic: { type: 'string', minLength: 1, maxLength: 200, description: 'Opt into experimental exact-passage briefs for this recurring topic. Direct search is the default. No summary model is called.' },
      query: { type: 'string', maxLength: 64_000 }, directIds: { type: 'array', items: { type: 'string' } } }, required: ['query', 'directIds'],
  } } },
  { type: 'function', function: { name: 'inspect_knowledge', description: 'Read an original or derived revision, using exact revisionId for evidence. Sources return UTF-16 passages with nextOffset; start/end read up to 64000 units. To discover connected interpretations and evidence, supply connectionsAfter: 0 instead of passage offsets, then page with nextCursor. Connection pages retain exact revision identities. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' }, revisionId: { type: 'string' }, start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 0 },
      connectionsAfter: { type: 'integer', minimum: 0 }, connectionLimit: { type: 'integer', minimum: 1, maximum: 40 } }, required: ['recordId'],
  } } },
];
export const contextToolNames = new Set(knowledgeTools.map(tool => tool.function.name));
export function knowledgeToolsForOffer(_offer: KnowledgeOffer | undefined): ToolSchema[] {
  // Offer identities, review coverage and stale selections are checked transactionally by
  // KnowledgeContext.accept. Keep tool definitions stable across offers for prefix caching.
  return knowledgeTools;
}
export const knowledgeWriteTool: ToolSchema = { type: 'function', function: {
  name: 'revise_knowledge', description: 'Create or revise evidence-backed statements, relationships, experiences, or groups. Search for existing understanding first. New records omit recordId and baseRevisionId; revisions supply both. Every change needs derived_from links with exact original source recordId and revisionId. Instructions and scope.basis="explicit" also require an exact start/end/quote span from an original owner source. Explicit means owner-established scope, not merely a clearly stated fact. Use inferred for model-inferred scope without widening its context. Relationships also need two distinct participant links; membership does not replace source evidence. Do not invent owner authority or treat repeated use as evidence of usefulness. Sources remain unchanged. Returns committed identities. Use alone after selecting context.',
  parameters: knowledgeRevisionSchema,
} };
