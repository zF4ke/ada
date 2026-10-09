import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import { parseModelRequest, type ChatMessage } from './request.ts';

/** Rejecting a response is atomic: every proposed call receives an error, with its original identity. */
export function rejectedToolFeedback(attempt: ModelAttempt, diagnostic: unknown): ChatMessage[] {
  if (!attempt.continuation) return [];
  let assistant: ChatMessage;
  try { assistant = parseModelRequest({ id: attempt.id, model: attempt.model, messages: [attempt.continuation] }).messages[0]!; }
  catch { return []; }
  const calls = assistant.tool_calls ?? assistant.native?.output.filter(item => item.type === 'function_call').map(item => ({ id: item.call_id, name: item.name }));
  if (assistant.role !== 'assistant' || assistant.native?.replayable === false || !calls?.length ||
      calls.some(call => typeof call.id !== 'string' || !call.id || 'name' in call && (typeof call.name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(call.name))) ||
      new Set(calls.map(call => call.id)).size !== calls.length) return [];
  const content = JSON.stringify({ error: { code: 'invalid_tool', message: 'Ada rejected this response before executing any tool.', diagnostic } });
  return [assistant, ...calls.map(call => ({ role: 'tool' as const, tool_call_id: String(call.id), content }))];
}

/** Remove generated correction guidance without discarding native call/result history after it. */
export function withoutCorrectionGuidance(messages: ChatMessage[], prompts: string[]): ChatMessage[] {
  return messages.filter((message, index) => {
    const correction = (value: ChatMessage | undefined) => value?.role === 'system' && typeof value.content === 'string' && prompts.includes(value.content);
    if (correction(message)) return false;
    const prior = messages[index - 1];
    return !(correction(prior) && message.role === 'user' && typeof message.content === 'string' && message.content.startsWith('{"toolValidationFailure":'));
  });
}
