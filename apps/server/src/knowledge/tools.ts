import type { ToolSchema } from '../models/request.ts';
import { knowledgeDecisionSchema } from './activation.ts';
import { knowledgeRevisionSchema } from './content.ts';
import { consolidationSchema } from './consolidation.ts';

export const consolidationTool: ToolSchema = { type: 'function', function: {
  name: 'consolidate_knowledge', description: 'Merge redundant statement interpretations with the same scope, authority, uncertainty and validity, or undo a merge. Preserves original evidence, qualifications and revision history. Inspect all records first. Call alone after context selection.', parameters: consolidationSchema,
} };

export const knowledgeTools: ToolSchema[] = [
  { type: 'function', function: { name: 'inspect_knowledge_processing', description: 'Page pending intake digestion and changed-evidence reviews. Inspect original records before proposing revisions. Pass the last cursor for the next page; an empty page ends the scan. Reading does not clear reviews or strengthen knowledge. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { after: { type: 'integer', minimum: 0 } }, required: [] } } },
  { type: 'function', function: { name: 'inspect_knowledge_evidence', description: 'Read supporting, challenging and feedback provenance without counting copied interpretations as new sources. These are evidence identities, not a confidence or competence score. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' } }, required: ['recordId'] } } },
  { type: 'function', function: { name: 'inspect_task_experience', description: 'Inspect actual task observations and the context available at dispatch. Exposure is not approval or causal credit. Read pages with nextCursor before claiming complete history. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { taskId: { type: 'string' }, after: { type: 'integer', minimum: 0 } }, required: ['taskId'] } } },
  { type: 'function', function: { name: 'select_knowledge', description: 'Commit selection for the current knowledge offer. Explain exclusions of guidance and required evidence. Review every offered change. Use uncertain when its effect is unresolved. Call alone before acting.', parameters: knowledgeDecisionSchema } },
  { type: 'function', function: { name: 'search_knowledge', description: 'Request another knowledge offer for this task, preserving current selections as direct references. Candidate limits apply to one search, not total investigation. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { query: { type: 'string', maxLength: 64_000 }, directIds: { type: 'array', items: { type: 'string' } } }, required: ['query', 'directIds'],
  } } },
  { type: 'function', function: { name: 'inspect_knowledge', description: 'Read an original or derived knowledge revision. Use an exact revision for evidence, or omit it for current understanding. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' }, revisionId: { type: 'string' } }, required: ['recordId'],
  } } },
];
export const contextToolNames = new Set(knowledgeTools.map(tool => tool.function.name));
export const knowledgeWriteTool: ToolSchema = { type: 'function', function: {
  name: 'revise_knowledge', description: 'Create or revise evidence-backed statements, relationships, experiences, or groups. Search for existing understanding first. New records omit recordId and baseRevisionId; revisions supply both. Cite exact sources; do not invent owner authority or treat repeated use as evidence of usefulness. Sources remain unchanged. Returns committed identities. Use alone after selecting context.',
  parameters: knowledgeRevisionSchema,
} };
