import type { ConversationContext } from '../../../../packages/protocol/src/conversation-context.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { ModelContextLimits } from '../models/context-limits.ts';
import { modelBudgetDefaults } from '../models/context-limits.ts';
import { conversationContextPolicy, conversationInputTokens } from '../models/context-budget.ts';
import type { parseModelRequest } from '../models/request.ts';

export type ContextRequest = { commandId: string; active: boolean; request: ReturnType<typeof parseModelRequest>; attempt?: ModelAttempt };

/** Never expose source text or tool arguments in the desktop usage endpoint. */
export function conversationUsage(model: string, limits: ModelContextLimits, latest?: ContextRequest): ConversationContext {
  const contextTokens = limits.contextLength ?? null;
  const outputReserve = (latest?.request.model === model ? latest.request.generation?.maxOutputTokens : undefined)
    ?? limits.maxOutputTokens ?? modelBudgetDefaults.outputReserveTokens;
  const state: ConversationContext = { model, contextTokens, outputReserve,
    inputBudget: contextTokens === null ? null : Math.max(0, Math.floor(conversationInputTokens(contextTokens, outputReserve))), request: null };
  if (!latest || latest.request.model !== model) return state;
  const usage = latest.attempt?.usage;
  const reported = latest.attempt?.id === latest.request.id && usage?.inputScope === 'request' && usage.inputTokens !== null && usage.inputTokens !== undefined;
  let historySources = 0, followUpSources = 0, omitted = false;
  for (const message of latest.request.messages) {
    if (message.role !== 'user' || typeof message.content !== 'string') continue;
    try {
      const source = JSON.parse(message.content);
      if (!source?.currentSource) continue;
      historySources = Array.isArray(source.history?.items) ? source.history.items.length : 0;
      followUpSources = Array.isArray(source.followUps?.items) ? source.followUps.items.length : 0;
      omitted = Boolean(source.contextOmissions?.length);
      break;
    } catch { /* Ordinary user text is not a context envelope. */ }
  }
  state.request = { id: latest.request.id, commandId: latest.commandId, status: latest.attempt ? latest.active ? 'active' : 'finished' : 'prepared',
    inputTokens: reported ? usage!.inputTokens! : Math.ceil(Buffer.byteLength(JSON.stringify(latest.request)) * conversationContextPolicy.estimatedTokensPerByte),
    counting: reported ? 'reported' : 'estimated', historySources, followUpSources, omitted };
  return state;
}
