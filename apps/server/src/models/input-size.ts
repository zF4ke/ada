import type { ChatMessage } from './request.ts';
import { conversationContextPolicy } from './context-budget.ts';

// Codex's resized-image heuristic reserves about 1,844 tokens per image.
// This is input planning, not a tokenizer count or a provider billing estimate.
export const imageContextPolicy = { estimatedTokensPerImage: 1844 } as const;
type Input = { messages: ChatMessage[] };

/** Measure model-visible text separately from encoded image transport payloads. */
export function modelInputSize(request: Input) {
  let images = 0;
  const messages = request.messages.map(message => {
    images += message.images?.length ?? 0;
    if (!Array.isArray(message.content)) return message;
    return { ...message, content: message.content.map(part => {
      if (part.type !== 'image_url') return part;
      images++;
      return { ...part, image_url: { ...part.image_url, url: '' } };
    }) };
  });
  return { messageTextBytes: Buffer.byteLength(JSON.stringify(messages)),
    fixedBytes: Buffer.byteLength(JSON.stringify({ ...request, messages: [] })) - 2,
    images, imageTokens: images * imageContextPolicy.estimatedTokensPerImage };
}

/** Equivalent planning bytes let existing text projections compare one budget. */
export function modelContextBytes(request: Input, messageRatio: number = conversationContextPolicy.estimatedTokensPerByte) {
  if (!Number.isFinite(messageRatio) || messageRatio <= 0) throw new RangeError('Invalid message token estimate.');
  const size = modelInputSize(request);
  return size.messageTextBytes + size.fixedBytes + size.imageTokens / messageRatio;
}

export function estimatedModelInputTokens(request: Input, messageRatio: number = conversationContextPolicy.estimatedTokensPerByte) {
  if (!Number.isFinite(messageRatio) || messageRatio <= 0) throw new RangeError('Invalid message token estimate.');
  const size = modelInputSize(request);
  return size.messageTextBytes * messageRatio + size.fixedBytes * conversationContextPolicy.estimatedTokensPerByte + size.imageTokens;
}
