import type { ToolSchema } from '../models/request.ts';
import { knowledgeDecisionSchema } from './activation.ts';

export const knowledgeTools: ToolSchema[] = [
  { type: 'function', function: { name: 'select_knowledge', description: 'Commit selection for the current knowledge offer. Explain exclusions of guidance and required evidence. Review every offered change. Use uncertain when its effect is unresolved. Call alone before acting.', parameters: knowledgeDecisionSchema } },
  { type: 'function', function: { name: 'search_knowledge', description: 'Request another knowledge offer for this task, preserving current selections as direct references. Candidate limits apply to one search, not total investigation. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { query: { type: 'string', maxLength: 64_000 }, directIds: { type: 'array', items: { type: 'string' } } }, required: ['query', 'directIds'],
  } } },
  { type: 'function', function: { name: 'inspect_knowledge', description: 'Read an original or derived knowledge revision. Use an exact revision for evidence, or omit it for current understanding. Call alone.', parameters: {
    type: 'object', additionalProperties: false, properties: { recordId: { type: 'string' }, revisionId: { type: 'string' } }, required: ['recordId'],
  } } },
];
export const contextToolNames = new Set(knowledgeTools.map(tool => tool.function.name));
