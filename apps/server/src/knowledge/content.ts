import Ajv from 'ajv';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeContent, KnowledgeLink, SourceContent } from '../../../../packages/protocol/src/knowledge.ts';

const text = { type: 'string', minLength: 1, maxLength: 200_000 }, uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const shape = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties });
const scope = shape({ mode: { enum: ['global', 'contextual', 'unknown'] }, basis: { enum: ['explicit', 'inferred'] }, description: { type: 'string', maxLength: 64_000 }, entities: { type: 'array', uniqueItems: true, items: text },
  targets: { ...shape({ taskIds: { type: 'array', minItems: 1, uniqueItems: true, items: uuid }, applications: { type: 'array', minItems: 1, uniqueItems: true, items: text } }, []), minProperties: 1 },
}, ['mode', 'basis', 'description', 'entities']);
const ajv = new Ajv({ strict: true, allErrors: false });
const validateSourceShape = ajv.compile(shape({ kind: { const: 'source' }, origin: { enum: ['owner', 'import', 'observation'] },
  text: { type: 'string', minLength: 1, maxLength: 4_000_000 }, author: text, occurredAt: { type: 'string', maxLength: 64 },
  external: shape({ namespace: { type: 'string', minLength: 1, maxLength: 256 }, id: { type: 'string', minLength: 1, maxLength: 4096 } }),
}, ['kind', 'origin', 'text']));
export function validateSource(source: unknown): asserts source is SourceContent {
  if (!validateSourceShape(source) || (source as SourceContent).occurredAt !== undefined && !Number.isFinite(Date.parse((source as SourceContent).occurredAt!))) {
    throw new CommandError('invalid_input', 'Invalid original source.');
  }
}
const validateContent = ajv.compile({ oneOf: [
  shape({ kind: { const: 'statement' }, mode: { enum: ['assertion', 'instruction', 'preference', 'inference'] }, text, uncertainty: { enum: ['asserted', 'tentative', 'unknown'] }, scope }),
  shape({ kind: { const: 'relationship' }, relation: text, description: text, state: { enum: ['proposed', 'supported', 'disputed'] }, scope }),
  shape({ kind: { const: 'experience' }, taskId: uuid, summary: text, attempts: { type: 'array', uniqueItems: true, items: uuid }, attribution: { enum: ['unassessed', 'unresolved', 'supported', 'challenged'] } }),
  shape({ kind: { const: 'asset' }, name: text, mediaType: text, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, bytes: { type: 'integer', minimum: 0 }, purpose: text }),
  shape({ kind: { const: 'group' }, name: text, purpose: text, abilityEvidence: { enum: ['unassessed', 'observed'] } }),
] });
const validateLinks = ajv.compile({ type: 'array', maxItems: 1000, items: shape({ recordId: uuid, revisionId: uuid,
  role: { enum: ['derived_from', 'supports', 'challenges', 'supersedes', 'qualifies', 'participant', 'choice', 'outcome', 'feedback', 'member', 'related'] },
  span: shape({ start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 1 }, quote: text }),
}, ['recordId', 'role']) });

export function validateKnowledge(content: unknown, links: unknown): asserts content is KnowledgeContent {
  if (!validateContent(content) || !validateLinks(links)) throw new CommandError('invalid_input', 'Invalid knowledge content or references.');
  const typed = content as KnowledgeContent, refs = links as KnowledgeLink[];
  if ('scope' in typed && typed.scope.targets && typed.scope.mode !== 'contextual') throw new CommandError('invalid_input', 'Explicit targets require contextual scope.');
  if (!refs.some(link => link.role === 'derived_from' && link.revisionId)) throw new CommandError('invalid_input', 'Derived knowledge needs exact source evidence.');
  if (typed.kind === 'relationship' && new Set(refs.filter(link => link.role === 'participant').map(link => link.recordId)).size < 2) throw new CommandError('invalid_input', 'A relationship needs distinct participants.');
  if (typed.kind === 'group' && !refs.some(link => link.role === 'member')) throw new CommandError('invalid_input', 'A group needs referenced members.');
  if (typed.kind === 'statement' && typed.mode === 'instruction' && typed.uncertainty !== 'asserted') throw new CommandError('invalid_input', 'Tentative understanding cannot become an instruction.');
}
