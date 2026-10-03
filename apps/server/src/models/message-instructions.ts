import type { ChatMessage } from './request.ts';

/** Keep trusted instructions in one prefix without moving conversation or tool evidence. */
export function leadingModelInstructions(messages: ChatMessage[]): ChatMessage[] {
  const instructions = messages.filter(message => message.role === 'system');
  if (!instructions.length || instructions.length === 1 && messages[0]?.role === 'system') return messages;
  const content = instructions.map(message => typeof message.content === 'string' ? message.content
    : message.content?.map(part => part.type === 'text' ? part.text : '').join('\n') ?? '').join('\n\n');
  return [{ role: 'system', content }, ...messages.filter(message => message.role !== 'system')];
}
