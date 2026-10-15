import type { FollowThroughJob } from './store.ts';
import { boundConversationContext } from './context.ts';
import { isCodexModel } from '../../../../packages/protocol/src/models.ts';
import { conversationContextPolicy, nextOptionalContextFraction } from '../models/context-budget.ts';

type Request = FollowThroughJob['request'];
function context(request: Request) {
  const index = request.messages.findIndex(message => message.role === 'user' && typeof message.content === 'string');
  if (index < 0) return undefined;
  try {
    const value = JSON.parse(request.messages[index]!.content as string);
    return typeof value?.originalQuestion === 'string' ? { index, value } : undefined;
  } catch { return undefined; }
}

/** Reuse conversation projection while retaining the exact question and complete latest read frame. */
export function fitFollowThroughContext(request: Request, window: number | undefined, outputReserve: number, fraction = 1): Request {
  if (isCodexModel(request.model) && fraction === 1) return request;
  const found = context(request); if (!found) return request;
  const payload = { ...found.value, currentSource: { commandId: found.value.task?.sourceCommandId, targetId: found.value.task?.id },
    history: { items: found.value.history ?? [], direction: 'before' } };
  const prepared = { ...request, messages: request.messages.map((message, index) => index === found.index ? { ...message, content: JSON.stringify(payload) } : message) };
  const fitted = boundConversationContext(prepared, window, outputReserve, { optionalFraction: fraction, preferredInputTokens: conversationContextPolicy.preferredInputTokens });
  return { ...fitted, messages: fitted.messages.map((message, index) => {
    if (index !== found.index || typeof message.content !== 'string') return message;
    const value = JSON.parse(message.content);
    return { ...message, content: JSON.stringify({ ...value, history: value.history.items }) };
  }) };
}

export function shrinkFollowThroughContext(request: Request, window: number | undefined, outputReserve: number): Request | undefined {
  const found = context(request); if (!found) return undefined;
  const fraction = nextOptionalContextFraction(found.value.contextBudget?.projectedFraction ?? 1);
  if (fraction === undefined) return undefined;
  const fitted = fitFollowThroughContext(request, window, outputReserve, fraction);
  return Buffer.byteLength(JSON.stringify(fitted.messages)) < Buffer.byteLength(JSON.stringify(request.messages)) ? fitted : undefined;
}
