import { encode } from 'gpt-tokenizer/encoding/cl100k_base';
import { ModelError } from './json.ts';

export const embeddingLimits = { inputTokens: 8000, inputs: 2048, batchTokens: 300_000 };
export const embeddingTokenizer = 'gpt-tokenizer@4.0.0/cl100k_base';
export function embeddingTokens(text: string): number {
  if (!text.isWellFormed()) throw new ModelError('invalid_embedding', 'Embedding input contains an unpaired Unicode surrogate. The original source is retained.');
  return encode(text, { disallowedSpecial: new Set() }).length;
}
export function validateEmbeddingInputs(inputs: string[]) {
  if (!inputs.length || inputs.length > embeddingLimits.inputs) throw new ModelError('invalid_embedding', 'The embedding batch has too many or no inputs.');
  let total = 0;
  for (const input of inputs) {
    const tokens = embeddingTokens(input);
    if (!tokens || tokens > embeddingLimits.inputTokens) throw new ModelError('invalid_embedding', 'Segment this input before embedding; it exceeds the input token limit or is empty.');
    total += tokens;
  }
  if (total > embeddingLimits.batchTokens) throw new ModelError('invalid_embedding', 'Split this embedding batch before dispatch; its aggregate token count is too large.');
  return total;
}
