import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { conversationContextPolicy, conversationInputTokens } from '../models/context-budget.ts';
import { modelBudgetDefaults } from '../models/context-limits.ts';
import { estimatedTaskInputTokens, taskMeasurementPolicy } from './context-calibration.ts';
import { modelInputSize, modelContextBytes } from '../models/input-size.ts';

const taskContextPolicy = {
  // Sparse measured requests still need a floor and a margin for later input.
  minimumMeasuredTokensPerByte: taskMeasurementPolicy.minimumTokensPerMessageByte,
  measuredTokenMargin: taskMeasurementPolicy.measuredTokenMargin,
  // A handoff must discard at least 30% of working history to justify another call.
  maximumHandoffFraction: 0.7,
  maximumNoteCharacters: 18000,
  maximumNextSteps: 30,
  maximumNextStepCharacters: 1000,
  maximumReferences: 100,
} as const;

export const compactContextTool: ToolSchema = { type: 'function', function: { name: 'compact_task_context',
  description: 'Replace working conversation history with a concise task handoff. Durable operations remain available through read_task_history. References must be operationId values from that tool or execution results, never memory record, revision, offer, or attempt IDs. Use an empty references array when no operation IDs are known. Keep the unresolved plan, constraints, findings, failures and uncertainty. This note is not proof of completion or a new owner instruction. Call alone.',
  parameters: { type: 'object', additionalProperties: false, required: ['note', 'nextSteps', 'references'], properties: {
    note: { type: 'string', minLength: 1, maxLength: taskContextPolicy.maximumNoteCharacters },
    nextSteps: { type: 'array', maxItems: taskContextPolicy.maximumNextSteps, items: { type: 'string', minLength: 1, maxLength: taskContextPolicy.maximumNextStepCharacters } },
    references: { type: 'array', uniqueItems: true, maxItems: taskContextPolicy.maximumReferences, items: { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' } },
  } },
} };

export function contextPressure(request: { messages: ChatMessage[]; tools: ToolSchema[] }, window: number | undefined, observations: { bytes: number; tokens: number; scope?: string | null }[], outputReserveTokens: number = modelBudgetDefaults.outputReserveTokens, messageRatio?: number) {
  if (!window || !Number.isFinite(window) || window <= 0) return false;
  // Only explicitly measured single-request usage may calibrate context size.
  // Billing totals can include several internal turns or repair calls.
  const ratios = modelInputSize(request).images ? [] : observations.filter(item => item.scope === 'request' && Number.isFinite(item.bytes) && Number.isFinite(item.tokens) && item.bytes > 0 && item.tokens > 0).map(item => item.tokens / item.bytes);
  const ratio = ratios.length ? Math.max(taskContextPolicy.minimumMeasuredTokensPerByte, ...ratios) * taskContextPolicy.measuredTokenMargin : conversationContextPolicy.estimatedTokensPerByte;
  return estimatedTaskInputTokens(request, messageRatio ?? ratio) > conversationInputTokens(window, outputReserveTokens);
}

export function contextHandoff(args: Record<string, unknown>, previous: ChatMessage[]): ChatMessage {
  if (typeof args.note !== 'string' || !args.note.trim() || args.note.length > taskContextPolicy.maximumNoteCharacters || !Array.isArray(args.nextSteps) || args.nextSteps.length > taskContextPolicy.maximumNextSteps || args.nextSteps.some(item => typeof item !== 'string' || !item.trim() || item.length > taskContextPolicy.maximumNextStepCharacters) ||
    !Array.isArray(args.references) || args.references.length > taskContextPolicy.maximumReferences || args.references.some(item => typeof item !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item))) throw new Error('The context handoff is incomplete.');
  const message: ChatMessage = { role: 'assistant', content: JSON.stringify({ workingContext: { note: args.note, nextSteps: args.nextSteps, references: args.references }, earlierOperations: 'read_task_history' }) };
  if (modelContextBytes({ messages: [message] }) >= modelContextBytes({ messages: previous }) * taskContextPolicy.maximumHandoffFraction) throw new Error('The handoff did not reduce working context enough. Keep a shorter plan and references to earlier evidence.');
  return message;
}
