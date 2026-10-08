import ownerInstructions from '../../../../resources/prompts/work.md';
import identity from '../../../../resources/prompts/identity.md';
import knowledgeInstructions from '../../../../resources/prompts/knowledge.md';
import writing from '../../../../resources/prompts/writing.md';
import memoryReviewInstructions from '../../../../resources/prompts/memory-review.md';

/** Autonomous review and owner assignments have different authority and available actions. */
export function taskInstructions(purpose: 'owner' | 'memory-review' = 'owner') {
  return purpose === 'memory-review' ? [memoryReviewInstructions, identity, knowledgeInstructions, writing].join('\n')
    : [ownerInstructions, identity, knowledgeInstructions, writing].join('\n');
}
