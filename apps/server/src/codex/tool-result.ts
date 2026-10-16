import type { ChatMessage } from '../models/request.ts';

/** Only Ada's native continuation creates this wrapper; tool data cannot select wire frames. */
export class CodexObservedResult {
  constructor(readonly value: unknown, readonly imageMessages: ChatMessage[]) {}
}
