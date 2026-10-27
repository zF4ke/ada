import type { Persistence } from '../persistence.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { FollowThroughJob } from './store.ts';
import type { SemanticIndex } from '../knowledge/indexer.ts';
import { interpretationTools } from './tools.ts';
import { readConversationTool } from './retrieval.ts';
import { interpreterReadResult } from './tool-result.ts';
import { interpreterToolResultBytes } from '../models/context-budget.ts';
import { followThroughPolicy } from './follow-through-policy.ts';

export type FollowThroughPersistence = Pick<Persistence, 'interpretation' | 'work' | 'schedules' | 'search' | 'experience' | 'knowledge'> & Partial<Pick<Persistence, 'dataDirectory'>>;
export const continuationToolName = 'request_task_continuation';
const readableTools = new Set(['inspect_host_environment', 'inspect_external_projects', 'inspect_conversation_failure', 'inspect_task_progress', 'conversation_history', 'inspect_schedules',
  'search_knowledge', 'inspect_knowledge', 'inspect_task_experience', 'inspect_knowledge_evidence', 'inspect_recent_threads', 'read_external_thread', 'search_external_threads']);
export const followThroughTools: ToolSchema[] = [
  ...interpretationTools.filter(tool => readableTools.has(tool.function.name)),
  { type: 'function', function: {
    name: continuationToolName,
    description: 'Continue the original work when a concrete part of the owner request remains unresolved. State the missing result and why retained evidence shows it is still required. This starts a follow-on linked to the completed task, preserving its result. Do not expand scope or request an automatic second review. Call this tool alone. Otherwise answer the owner directly.',
    parameters: { type: 'object', additionalProperties: false, required: ['goal', 'reason'], properties: {
      goal: { type: 'string', minLength: 1, maxLength: followThroughPolicy.maximumContinuationGoalCharacters },
      reason: { type: 'string', minLength: 1, maxLength: followThroughPolicy.maximumContinuationReasonCharacters },
    } },
  } },
];

/** Read receipts remain a complete provider frame and are persisted before another call. */
export async function followThroughReads(persistence: FollowThroughPersistence, job: FollowThroughJob, result: ModelAttempt,
  signal: AbortSignal, contextWindow?: number, retrieval?: Pick<SemanticIndex, 'query'>, continuationError?: string) {
  if (!result.continuation || !result.tools?.length) throw new Error('The task answer returned tools without a continuation frame.');
  const messages: ChatMessage[] = [...job.request.messages, result.continuation as ChatMessage];
  const resultBytes = interpreterToolResultBytes(contextWindow, result.tools.length);
  let rejected = false;
  for (const tool of result.tools) {
    signal.throwIfAborted();
    const read = readableTools.has(tool.name)
      ? await readConversationTool(persistence, tool, { commandId: job.commandId, targetId: job.taskId }, signal, retrieval)
      : { rejected: true, value: { error: { code: 'invalid_input', tool: tool.name,
        message: continuationError ?? (tool.name === continuationToolName && result.tools.length === 1
          ? `Describe concrete unfinished work with a nonempty goal of at most ${followThroughPolicy.maximumContinuationGoalCharacters} characters and reason of at most ${followThroughPolicy.maximumContinuationReasonCharacters} characters. No work was started.`
          : 'Use available read-only tools, or request_task_continuation alone for unresolved original work. No action was performed.') } } };
    rejected ||= read.rejected;
    const presented = interpreterReadResult(tool.name, read.value, resultBytes);
    rejected ||= presented.rejected;
    messages.push({ role: 'tool', tool_call_id: tool.id,
      content: JSON.stringify(presented.value) });
  }
  return { messages, rejected };
}

export function taskContinuation(result: ModelAttempt): { goal: string; reason: string } | undefined {
  const call = result.tools?.find(tool => tool.name === continuationToolName);
  if (!call || result.tools?.length !== 1) return undefined;
  const { goal, reason } = call.arguments;
  if (typeof goal !== 'string' || !goal.trim() || goal.length > followThroughPolicy.maximumContinuationGoalCharacters ||
      typeof reason !== 'string' || !reason.trim() || reason.length > followThroughPolicy.maximumContinuationReasonCharacters) return undefined;
  return { goal, reason };
}
