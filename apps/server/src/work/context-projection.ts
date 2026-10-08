import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { ModelError } from '../models/json.ts';
import { conversationInputBytes, conversationInputTokens, conversationContextPolicy, nextOptionalContextFraction } from '../models/context-budget.ts';
import { boundedModelToolResult } from '../knowledge/model-preview.ts';
import { modelBudgetDefaults, type ModelContextLimits } from '../models/context-limits.ts';
import { modelRepairPolicy } from '../models/repair-policy.ts';

type Request = { messages: ChatMessage[]; tools: ToolSchema[] };
const policy = {
  // A quarter of remaining input is enough for one preview while leaving other receipts room.
  maximumPreviewFraction: 0.25,
  maximumReceiptStringCharacters: 256,
} as const;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function payload(message: ChatMessage) {
  if (typeof message.content !== 'string') return undefined;
  try { return object(JSON.parse(message.content)); } catch { return undefined; }
}
function omittedReceipt(value: Record<string, unknown>) {
  if (typeof value.operationId !== 'string') return undefined;
  const result = object(value.result), summary: Record<string, unknown> = {};
  for (const key of ['path', 'hash', 'bytes', 'exitCode', 'truncated']) {
    const item = result?.[key];
    if (typeof item === 'number' || typeof item === 'boolean' || typeof item === 'string' && item.length <= policy.maximumReceiptStringCharacters) summary[key] = item;
  }
  return { operationId: value.operationId, outcome: value.outcome, result: summary, resultOmitted: true,
    originalBytes: bytes(value), retrieval: { tool: 'read_task_history', operationId: value.operationId, offset: 0 } };
}

function knowledgeReferences(value: unknown) {
  const references = new Map<string, Record<string, unknown>>();
  function collect(item: unknown) {
    if (Array.isArray(item)) { for (const child of item) collect(child); return; }
    const record = object(item);
    if (!record) return;
    if (typeof record.recordId === 'string') {
      const reference = { recordId: record.recordId, ...(typeof record.revisionId === 'string' ? { revisionId: record.revisionId } : {}) };
      references.set(JSON.stringify(reference), reference);
    }
    for (const child of Object.values(record)) collect(child);
  }
  collect(value);
  const knowledge = object(value);
  return { omitted: true, references: [...references.values()],
    activationId: object(knowledge?.activation)?.id, offerId: object(knowledge?.knowledgeOffer)?.id };
}

/** Keep native call groups and durable evidence exact; project only model-facing results. */
export function fitTaskContext<T extends Request>(request: T, limits: ModelContextLimits | undefined, fraction = 1, messageRatio?: number,
  preferredInputTokens?: number): T {
  if (!limits?.contextLength && !preferredInputTokens) return request;
  const contextLength = limits?.contextLength ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(messageRatio) || !messageRatio || messageRatio <= 0) messageRatio = undefined;
  const output = limits?.maxOutputTokens ?? modelBudgetDefaults.outputReserveTokens;
  const fixedBytes = bytes({ ...request, messages: [] }) - 2;
  // Schemas and request options are unmeasured. Calibration cannot discount new tools.
  const budget = messageRatio === undefined ? conversationInputBytes(contextLength, output)
    : fixedBytes + Math.max(0, (conversationInputTokens(contextLength, output) - fixedBytes * conversationContextPolicy.estimatedTokensPerByte) / messageRatio);
  const preferredBudget = preferredInputTokens ? preferredInputTokens / conversationContextPolicy.estimatedTokensPerByte : budget;
  if (fraction === 1 && bytes(request) <= Math.min(budget, preferredBudget)) return request;
  const fail = () => new ModelError('input_limit', 'The model context cannot fit the task goal, instructions, native calls and tool schemas. Load a larger context or choose a smaller task or model output allowance. Retained evidence has not been changed.');
  const parsed = request.messages.map(payload);
  const calls = new Map(request.messages.flatMap(message => message.tool_calls?.map(call => [call.id, call.function.name] as const) ?? []));
  const skeleton = request.messages.map((message, i) => {
    const value = parsed[i];
    if (!value) return message;
    const receipt = message.role === 'tool' && omittedReceipt(value);
    if (receipt) return { ...message, content: JSON.stringify(receipt) };
    if (message.role === 'tool' && message.tool_call_id && bytes(value) > budget * policy.maximumPreviewFraction) {
      const name = calls.get(message.tool_call_id);
      if (name && name !== 'read_task_history') {
        try { return { ...message, content: JSON.stringify(boundedModelToolResult(name, value, Math.max(1, Math.floor(budget * policy.maximumPreviewFraction)))) }; }
        catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; }
      }
    }
    // The coordinator appends its context last. Earlier user messages include the exact task goal.
    if (i === request.messages.length - 1 && message.role === 'user' && value.knowledge && value.clock) return { ...message, content: JSON.stringify({ ...value,
      knowledge: knowledgeReferences(value.knowledge), previousMemoryInsights: undefined,
      taskEvidenceOmitted: true, retrieval: 'search_knowledge and inspect_knowledge by the supplied exact revision references' }) };
    return message;
  });
  const mandatoryBytes = bytes({ ...request, messages: skeleton });
  if (mandatoryBytes > budget) throw fail();
  const workingBudget = Math.max(mandatoryBytes, Math.min(budget, preferredBudget));
  const optionalBudget = Math.max(0, workingBudget - mandatoryBytes) * fraction;
  const previewBudget = Math.max(1, Math.floor(optionalBudget * policy.maximumPreviewFraction));
  const messages = request.messages.map((message, i) => {
    const value = parsed[i];
    if (!value) return message;
    if (skeleton[i] !== message && message.role === 'tool') return bytes(value) <= previewBudget ? message : skeleton[i]!;
    if (skeleton[i] !== message) {
      if (bytes(value) <= previewBudget) return message;
      try {
        const projected = object(boundedModelToolResult('search_knowledge', { ...value, originalRequest: undefined }, previewBudget));
        return { ...message, content: JSON.stringify({ ...projected, originalRequest: value.originalRequest }) };
      }
      catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; return skeleton[i]!; }
    }
    if (message.role === 'tool' && message.tool_call_id && bytes(value) > previewBudget) {
      const name = calls.get(message.tool_call_id);
      if (name && name !== 'read_task_history') {
        try { return { ...message, content: JSON.stringify(boundedModelToolResult(name, value, previewBudget)) }; }
        catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; }
      }
    }
    return message;
  });
  // Many small receipts can together exceed the allowance. Their full results remain durable.
  let projected = { ...request, messages };
  if (bytes(projected) > workingBudget) projected = { ...request, messages: skeleton };
  if (bytes(projected) > budget) throw fail();
  return projected;
}

export function smallerTaskContextFraction(current = 1): number | undefined { return nextOptionalContextFraction(current); }
export const semanticRepairMessage = `The model could not produce valid task tools after ${modelRepairPolicy.maximumConsecutiveRepairs} correction calls. Progress and evidence are retained. Choose another model or continue after correcting its configuration.`;
