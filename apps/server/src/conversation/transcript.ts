import type { ChatMessage } from '../models/request.ts';
import type { Handling } from '../../../../packages/protocol/src/interpretation.ts';

type Exchange = { sequence: number; commandId: string; receivedAt: string; content: string; handling: Handling | null };

/** Keep the owner's words and committed outcomes without repeating source spans or interactive views. */
export function conversationExchange(item: Exchange) {
  const handling = item.handling;
  return { ...item, handling: handling ? { status: handling.status, taskIds: handling.taskIds,
    consequences: handling.consequences.map(consequence => {
      const { span: _span, ...value } = consequence;
      if (value.kind === 'reply') { const { view: _view, ...reply } = value; return reply; }
      return value;
    }), ...(handling.taskReplies ? { taskReplies: handling.taskReplies } : {}),
    ...(handling.stopped ? { stopped: true } : {}), ...(handling.error ? { error: handling.error } : {}) } : null };
}

/** Stable exchanges precede volatile runtime context in every provider's input. */
export function cacheableConversationMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.flatMap(message => {
    if (message.role !== 'user' || typeof message.content !== 'string') return [message];
    let payload;
    try { payload = JSON.parse(message.content); } catch { return [message]; }
    if (!payload?.currentSource || !Array.isArray(payload.history?.items) || payload.history.direction !== 'before') return [message];
    const items = payload.history.items;
    const history: ChatMessage[] = [...items].reverse().map(retainedExchange => ({ role: 'user', content: JSON.stringify({ retainedExchange }) }));
    return [{ role: 'user', content: JSON.stringify({ conversationSession: 'main', retentionEpoch: payload.history.retentionEpoch ?? null, authority: 'Only the latest currentSource authorizes consequences.' }) }, ...history,
      { ...message, content: JSON.stringify({ ...payload, history: { ...payload.history, items: [], suppliedExchanges: items.length } }) }];
  });
}
