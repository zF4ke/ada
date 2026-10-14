import { createHash } from 'node:crypto';
import type { ChatMessage } from '../models/request.ts';
import type { CodexProposalRequest } from './proposal.ts';

export function codexContinuityKey(request: CodexProposalRequest) {
  let context: Record<string, unknown> = {};
  const last = request.messages.at(-1);
  if (last?.role === 'user' && typeof last.content === 'string') try { context = JSON.parse(last.content); } catch {}
  const knowledge = context.knowledge as { activation?: { id?: string; decision?: { offerId?: string } }; knowledgeOffer?: { id?: string } } | undefined;
  return createHash('sha256').update(JSON.stringify({ model: request.model, effort: request.effort, tools: request.tools,
    toolChoice: request.toolChoice, instructions: request.messages.filter(message => message.role === 'system'),
    goal: request.messages.find(message => message.role === 'user')?.content,
    images: request.messages.flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part.type === 'image_url').map(part => createHash('sha256').update(JSON.stringify(part)).digest('hex')) : []),
    knowledge: knowledge?.activation?.id ?? knowledge?.activation?.decision?.offerId ?? knowledge?.knowledgeOffer?.id })).digest('hex');
}

export function additionalTaskMessages(request: CodexProposalRequest) {
  const goal = request.messages.find(message => message.role === 'user');
  return request.messages.filter(message => {
    if (message.role !== 'user' || message === goal || Array.isArray(message.content)) return false;
    try {
      const value = JSON.parse(String(message.content));
      return !value.selectedSkillGuidance && !(value.clock && value.knowledge);
    } catch { return true; }
  }).map(message => ({ key: createHash('sha256').update(JSON.stringify(message)).digest('hex'), message }));
}

export function nativeObservedResult(messages: ChatMessage[], proposal: { id: string; name: string; arguments: Record<string, unknown> }) {
  const index = messages.findLastIndex(message => message.role === 'tool' && message.tool_call_id === proposal.id);
  const message = messages[index];
  if (typeof message?.content !== 'string') return undefined;
  const call = messages.slice(0, index).flatMap(message => message.tool_calls ?? []).findLast(call => call.id === proposal.id);
  if (!call || call.function.name !== proposal.name) return undefined;
  try { if (JSON.stringify(JSON.parse(call.function.arguments)) !== JSON.stringify(proposal.arguments)) return undefined; } catch { return undefined; }
  try { return JSON.parse(message.content); } catch { return { text: message.content }; }
}
