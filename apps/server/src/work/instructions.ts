import ownerInstructions from '../../../../resources/prompts/work.md';
import identity from '../../../../resources/prompts/identity.md';
import knowledgeInstructions from '../../../../resources/prompts/knowledge.md';
import memoryRecall from '../../../../resources/prompts/memory-recall.md';
import writing from '../../../../resources/prompts/writing.md';
import memoryReviewInstructions from '../../../../resources/prompts/memory-review.md';
import { integrationGuidance } from './integration-guidance.ts';
import type { ToolSchema } from '../models/request.ts';

/** Autonomous review and owner assignments have different authority and available actions. */
export function taskInstructions(purpose: 'owner' | 'memory-review' = 'owner', tools: readonly ToolSchema[] = [], guidance: readonly { text: string; names: readonly string[] }[] = []) {
  return purpose === 'memory-review' ? [memoryReviewInstructions, identity, knowledgeInstructions, memoryRecall, writing].join('\n')
    : [ownerInstructions, identity, knowledgeInstructions, memoryRecall, writing, integrationGuidance(tools, guidance)].filter(Boolean).join('\n');
}
