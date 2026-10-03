/** Fallback estimates until the provider supplies an exact tokenizer count. */
export const conversationContextPolicy = {
  // UTF-8 bytes include serialized tool schemas. Two bytes per token is a
  // conservative estimate, not a tokenizer guarantee; input-limit recovery remains required.
  estimatedTokensPerByte: 0.5,
  // Keep a quarter of the context free for tokenizer variance and subsequent turns.
  maximumInputFraction: 0.75,
  // Reserve output independently, plus space for provider chat-template overhead.
  templateReserveTokens: 1024,
  // Knowledge previews may spend half the window in bytes; retrieval batches a quarter.
  bootstrapKnowledgeFraction: 0.5,
  minimumKnowledgeBytes: 4096,
  toolResultFraction: 0.25,
  minimumToolResultBytes: 1024,
  // Default optional context can be retried at one half and one quarter.
  retryDivisor: 2,
  minimumRetryFraction: 0.25,
  // Omission markers keep a bounded sample of exact record identities.
  maximumOmissionReferences: 8,
} as const;

/** Count output and template reserves before projecting optional input records. */
export function conversationInputTokens(contextTokens: number, outputTokens: number): number {
  const policy = conversationContextPolicy;
  return Math.min(contextTokens * policy.maximumInputFraction,
    contextTokens - outputTokens - policy.templateReserveTokens);
}

export function conversationInputBytes(contextTokens: number, outputTokens: number): number {
  return conversationInputTokens(contextTokens, outputTokens) / conversationContextPolicy.estimatedTokensPerByte;
}

export function bootstrapKnowledgeBytes(contextTokens: number): number {
  return Math.max(conversationContextPolicy.minimumKnowledgeBytes,
    Math.floor(contextTokens * conversationContextPolicy.bootstrapKnowledgeFraction));
}

export function interpreterToolResultBytes(contextTokens: number | undefined, resultCount: number): number | undefined {
  if (!contextTokens) return undefined;
  return Math.max(conversationContextPolicy.minimumToolResultBytes,
    Math.floor(contextTokens * conversationContextPolicy.toolResultFraction / resultCount));
}

export function nextOptionalContextFraction(current: number): number | undefined {
  return current <= conversationContextPolicy.minimumRetryFraction ? undefined : current / conversationContextPolicy.retryDivisor;
}
