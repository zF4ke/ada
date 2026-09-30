import type { ToolSchema } from '../models/request.ts';
import { knowledgeDecisionSchema, knowledgeDecisionReviewSchema, knowledgeDecisionSelectionSchema } from './activation.ts';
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
  { type: 'function', function: { name: 'search_knowledge', description: 'Request another knowledge offer for this task, preserving current selections as direct references. Candidate limits apply to one search, not total investigation. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { query: { type: 'string', maxLength: 64_000 }, directIds: { type: 'array', items: { type: 'string' } } }, required: ['query', 'directIds'],
  } } },
  { type: 'function', function: { name: 'inspect_knowledge', description: 'Read an original or derived knowledge revision. Use an exact revision for evidence, or omit it for current understanding. Sources return exact UTF-16 passages with nextOffset. Supply start and optional end to read surrounding qualifications or continue; one read covers at most 64000 units. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' }, revisionId: { type: 'string' }, start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 0 } }, required: ['recordId'],
  } } },
];
export const contextToolNames = new Set(knowledgeTools.map(tool => tool.function.name));
export function knowledgeToolsForOffer(offer: KnowledgeOffer | undefined): ToolSchema[] {
  if (!offer) return knowledgeTools;
  const sequences = offer.changes.map(change => change.sequence), reviews = knowledgeDecisionReviewSchema;
  const unavailable = [...new Set([...offer.candidates.guidance, ...offer.candidates.candidates].filter(candidate => candidate.record.needsReview).map(candidate => candidate.record.recordId))];
  return knowledgeTools.map(tool => tool.function.name !== 'select_knowledge' ? tool : { ...tool, function: { ...tool.function, parameters: {
    ...knowledgeDecisionSchema, properties: { ...knowledgeDecisionSchema.properties, offerId: { type: 'string', const: offer.id }, selections: {
      ...knowledgeDecisionSelectionSchema,
      description: 'Select current records that do not need processing review. Stale interpretations remain inspectable: exclude them, select their original sources, inspect_knowledge_processing, then revise_knowledge with processing receipts. Inspection does not require selecting stale material.',
      ...(unavailable.length ? { items: { ...knowledgeDecisionSelectionSchema.items, not: { properties: { recordId: { enum: unavailable } } } } } : {}),
    }, reviews: {
      ...reviews, minItems: sequences.length, maxItems: sequences.length,
      ...(sequences.length ? { items: { ...reviews.items, properties: { ...reviews.items.properties, sequence: { type: 'integer', enum: sequences } } } } : {}),
    } },
  } } });
}
export const knowledgeWriteTool: ToolSchema = { type: 'function', function: {
  name: 'revise_knowledge', description: 'Create or revise evidence-backed statements, relationships, experiences, or groups. Search for existing understanding first. New records omit recordId and baseRevisionId; revisions supply both. Cite exact sources; do not invent owner authority or treat repeated use as evidence of usefulness. Sources remain unchanged. Returns committed identities. Use alone after selecting context.',
  parameters: knowledgeRevisionSchema,
} };
