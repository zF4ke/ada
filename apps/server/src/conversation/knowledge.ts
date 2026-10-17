import Ajv from 'ajv';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { resolveSourceSpan, type Consequence } from '../../../../packages/protocol/src/interpretation.ts';
import type { KnowledgeChange } from '../../../../packages/protocol/src/knowledge.ts';
import { knowledgeProposalSchema, prepareKnowledgeChanges } from '../knowledge/content.ts';

export const interpretationKnowledgeSchema = { ...knowledgeProposalSchema, minItems: 0,
  items: { ...knowledgeProposalSchema.items, properties: { ...knowledgeProposalSchema.items.properties,
    consequenceIndex: { type: 'integer', minimum: 0, maximum: 63,
      description: 'Required when content.kind is statement. The zero-based index of its note or tentative consequence in this response. Never point to a reply. The statement and consequence must cite the same source span.' },
  } },
};
const validate = new Ajv({ strict: true }).compile(interpretationKnowledgeSchema);
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };

/** Binds structured interpretation to this input without copying a second provisional statement. */
export function interpretKnowledge(raw: unknown, consequences: Consequence[], source: { recordId: string; revisionId: string; text: string }) {
  if (raw === undefined) return { changes: [] as KnowledgeChange[], assigned: new Map<number, KnowledgeChange>() };
  if (!validate(raw)) return invalid('Invalid structured interpretation.');
  const proposals = structuredClone(raw) as (Record<string, unknown> & { consequenceIndex?: number; links?: { role: string; recordId: string; revisionId?: string; span?: unknown }[] })[];
  for (const proposal of proposals) for (const link of proposal.links ?? []) {
    if (link.role === 'derived_from' && link.recordId === source.recordId && link.revisionId === source.revisionId && link.span) link.span = resolveSourceSpan(link.span, source.text);
  }
  const changes = proposals.length ? prepareKnowledgeChanges(proposals.map(({ consequenceIndex, ...proposal }) => proposal)) : [];
  const assigned = new Map<number, KnowledgeChange>();
  for (const [index, change] of changes.entries()) {
    const evidence = change.links.filter(link => link.role === 'derived_from' && link.recordId === source.recordId && link.revisionId === source.revisionId && link.span);
    if (!evidence.length) invalid('An input interpretation needs exact evidence in the current source.');
    const consequenceIndex = proposals[index]!.consequenceIndex;
    if (change.content.kind === 'statement' && consequenceIndex === undefined) invalid('Every statement interpretation must identify its note or tentative consequence.');
    const tentativeEvidence = consequences.some(consequence => consequence.kind === 'tentative' && evidence.some(link =>
      link.span!.start < consequence.span.end && link.span!.end > consequence.span.start));
    if (tentativeEvidence && (change.content.kind === 'statement' && (change.content.mode === 'instruction' || change.content.uncertainty === 'asserted') ||
      change.content.kind === 'relationship' && change.content.state === 'supported')) invalid('Tentative evidence cannot support an asserted statement or supported relationship.');
    if (consequenceIndex === undefined) continue;
    const consequence = consequences[consequenceIndex];
    if (!consequence || !['note', 'tentative'].includes(consequence.kind) || change.content.kind !== 'statement' || assigned.has(consequenceIndex)) {
      invalid('A note needs one statement interpretation.');
    }
    if (!evidence.some(link => link.span!.start === consequence!.span.start && link.span!.end === consequence!.span.end && link.span!.quote === consequence!.span.quote)) {
      invalid('The statement must cite the note it interprets.');
    }
    if (consequence!.kind === 'tentative' && change.content.kind === 'statement' && (change.content.mode === 'instruction' || change.content.uncertainty === 'asserted')) {
      invalid('Tentative input cannot become an asserted instruction or fact.');
    }
    assigned.set(consequenceIndex, change);
  }
  return { changes, assigned };
}
