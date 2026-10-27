import { createHash } from 'node:crypto';
import type { ChatMessage } from '../models/request.ts';
import type { CodexProposalRequest } from './proposal.ts';

function effectiveKnowledge(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const knowledge = value as { activation?: { id?: string; decision?: { selections?: { recordId: string; revisionId: string }[]; reviews?: { sequence: number; disposition: string; reason: string }[] }; evidence?: { recordId: string; revisionId: string }[] }; knowledgeOffer?: { id?: string } };
  if (!knowledge.activation) return knowledge.knowledgeOffer ? { offer: knowledge.knowledgeOffer.id } : undefined;
  const activation = knowledge.activation;
  if (!activation.decision?.selections) return { activation: activation.id };
  const references = (items: { recordId: string; revisionId: string }[] | undefined) => [...new Set((items ?? []).map(item => `${item.recordId}:${item.revisionId}`))].sort();
  return { selected: references(activation.decision.selections), evidence: references(activation.evidence),
    reviews: activation.decision?.reviews?.filter(review => review.disposition !== 'irrelevant') };
}

export function codexContinuityKey(request: CodexProposalRequest) {
  let context: Record<string, unknown> = {};
  const last = request.messages.at(-1);
  if (last?.role === 'user' && typeof last.content === 'string') try { context = JSON.parse(last.content); } catch {}
  return createHash('sha256').update(JSON.stringify({ model: request.model, effort: request.effort, tools: request.tools,
    toolChoice: request.toolChoice, instructions: request.messages.filter(message => message.role === 'system'),
    goal: request.messages.find(message => message.role === 'user')?.content,
    knowledge: effectiveKnowledge(context.knowledge) })).digest('hex');
}

export function codexImageMessages(messages: ChatMessage[]) {
  return messages.filter(message => message.role === 'user' && Array.isArray(message.content) && message.content.some(part => part.type === 'image_url'))
    .map(message => ({ key: createHash('sha256').update(JSON.stringify(message)).digest('hex'), message }));
}

export function additionalTaskMessages(request: CodexProposalRequest) {
  const goal = request.messages.find(message => message.role === 'user');
  return request.messages.filter(message => {
    if (message.role !== 'user' || message === goal || Array.isArray(message.content)) return false;
    try {
      const value = JSON.parse(String(message.content));
      return value.currentSource || !value.selectedSkillGuidance && !(value.clock && value.knowledge);
    } catch { return true; }
  }).map(message => ({ key: createHash('sha256').update(JSON.stringify(message)).digest('hex'), message }));
}

/** Incremental history can omit cached sources; its retention epoch still guards deletion. */
export function appendingConversationSources(messages: ChatMessage[]) {
  let anchored = false, appending = false;
  for (const message of messages) if (message.role === 'user' && typeof message.content === 'string') {
    try {
      const value = JSON.parse(message.content);
      anchored ||= value.conversationSession === 'main' && Object.hasOwn(value, 'retentionEpoch');
      appending ||= Boolean(value.currentSource && value.history?.mode === 'append' && value.history.direction === 'before');
    } catch { /* Plain text does not establish incremental coverage. */ }
  }
  return anchored && appending;
}

/** Native conversation caches must discard removed or revised retained sources. */
export function conversationSources(messages: ChatMessage[]) {
  const sources = new Map<string, { content: string; reply?: string }>();
  if (!messages.some(message => message.role === 'user' && typeof message.content === 'string' && message.content.includes('"conversationSession":"main"'))) return sources;
  for (const message of messages) if (message.role === 'user' && typeof message.content === 'string') {
    try {
      const value = JSON.parse(message.content), source = value.retainedExchange ?? value.currentSource;
      if (typeof source?.commandId === 'string' && typeof source.content === 'string') sources.set(source.commandId, {
        content: createHash('sha256').update(source.content).digest('hex'),
        ...(value.retainedExchange ? { reply: createHash('sha256').update(JSON.stringify(source.handling)).digest('hex') } : {}),
      });
    } catch { /* Other messages are not retained conversation sources. */ }
  }
  return sources;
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
