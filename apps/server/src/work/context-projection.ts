import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { ModelError } from '../models/json.ts';
import { conversationInputBytes, conversationInputTokens, conversationContextPolicy, nextOptionalContextFraction } from '../models/context-budget.ts';
import { boundedModelToolResult } from '../knowledge/model-preview.ts';
import { modelOutputReserve, type ModelContextLimits } from '../models/context-limits.ts';
import { modelRepairPolicy } from '../models/repair-policy.ts';
import { contextPressure } from './context.ts';
import { omittedTaskReceipt, projectTaskHistory, taskHistoryPolicy } from './history-projection.ts';
import { projectTaskKnowledge } from './knowledge-preview.ts';
import { minimumKnowledgeContract } from './knowledge-contract.ts';
import { estimatedTaskInputTokens } from './context-calibration.ts';
import { modelContextBytes } from '../models/input-size.ts';
import { omittedHistoryEvidence, requiredTaskResult, retainedTaskEvidence, taskToolGroups } from './tool-result-context.ts';
import { projectInheritedContext } from './follow-up.ts';

type Request = { messages: ChatMessage[]; tools: ToolSchema[]; generation?: { maxOutputTokens?: number } };
export type TaskContextPlan<T> = { compact: false; request: T } | { compact: true };

/** Optional evidence is projected before deciding whether native working history needs a handoff. */
export function planTaskContext<T extends Request>(request: T, limits: ModelContextLimits | undefined,
  options: { allowCompaction: boolean; pressureWindow?: number; optionalFraction?: number; messageRatio?: number; preferredInputTokens?: number; providerCompactsWorkingHistory?: boolean }): TaskContextPlan<T> {
  let projected: T;
  try { projected = fitTaskContext(request, limits, options.optionalFraction, options.messageRatio, options.preferredInputTokens); }
  catch (error) {
    if (error instanceof ModelError && error.code === 'input_limit' && options.allowCompaction) return { compact: true };
    throw error;
  }
  if (options.allowCompaction && contextPressure(projected, options.pressureWindow ?? limits?.contextLength, [], modelOutputReserve(limits, request.generation?.maxOutputTokens), options.messageRatio)) return { compact: true };
  const agedHistory = taskToolGroups(projected.messages).count > taskHistoryPolicy.minimumGroupsForHandoff;
  // The preview target is not provider capacity. Native providers compact their
  // accumulated thread without paying for a separate Ada handoff at this target.
  if (!options.providerCompactsWorkingHistory && options.allowCompaction && agedHistory && options.preferredInputTokens && estimatedTaskInputTokens(projected, options.messageRatio) > options.preferredInputTokens) return { compact: true };
  return { compact: false, request: projected };
}
const policy = {
  // A quarter of remaining input is enough for one preview while leaving other receipts room.
  maximumPreviewFraction: 0.25,
} as const;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function payload(message: ChatMessage) {
  if (typeof message.content !== 'string') return undefined;
  try { return object(JSON.parse(message.content)); } catch { return undefined; }
}

function projectInspectionBatch<T extends Request>(request: T, maximumBytes: number): T {
  const { groups, count } = taskToolGroups(request.messages);
  const fresh = [...groups].filter(([, group]) => group.index === count - 1);
  if (fresh.length < 2 || fresh.some(([, group]) => group.name !== 'inspect_knowledge')) return request;
  const identities = new Set(fresh.map(([id]) => id));
  const results = request.messages.flatMap((message, index) => {
    if (message.role !== 'tool' || !identities.has(message.tool_call_id ?? '')) return [];
    const value = payload(message);
    if (!value) return [];
    const passage = Array.isArray(value.passages) ? object(value.passages[0]) : undefined;
    const priorRetrieval = object(value.retrieval);
    const start = typeof passage?.start === 'number' ? passage.start : priorRetrieval?.tool === 'inspect_knowledge' && typeof priorRetrieval.start === 'number' ? priorRetrieval.start : undefined;
    const narrowing = { recordId: value.recordId, revisionId: value.revisionId, kind: value.kind, origin: value.origin,
      inspectionOmitted: true, qualificationsOmitted: true,
      error: 'This inspection cannot fit with the current instructions and other reads. No evidence text was delivered. Inspect this exact revision separately or request a narrower range.',
      retrieval: { tool: 'inspect_knowledge', recordId: value.recordId, revisionId: value.revisionId,
        ...(start !== undefined ? { start } : {}) } };
    const minimum = bytes(value) <= bytes(narrowing) ? value : narrowing;
    return [{ index, value, size: bytes(value), minimum, minimumBytes: bytes(minimum) }];
  });
  if (results.reduce((total, result) => total + result.size, 0) <= maximumBytes) return request;
  const messages = [...request.messages];
  const minimumBytes = results.reduce((total, result) => total + result.minimumBytes, 0);
  let remaining = Math.max(0, maximumBytes - minimumBytes);
  // Small receipts keep their full text. Remaining capacity is shared by longer reads.
  for (const [position, result] of [...results].sort((left, right) => left.size - right.size).entries()) {
    const allowance = result.minimumBytes + Math.floor(remaining / (results.length - position));
    let value: unknown;
    try { value = boundedModelToolResult('inspect_knowledge', result.value, allowance, { preserveQualifications: true }); }
    catch (error) {
      if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error;
      value = result.minimum;
    }
    remaining -= bytes(value) - result.minimumBytes;
    if (value !== result.value) messages[result.index] = { ...messages[result.index]!, content: JSON.stringify(value) };
  }
  return { ...request, messages };
}

/** Keep native call groups and durable evidence exact; project only model-facing results. */
export function fitTaskContext<T extends Request>(request: T, limits: ModelContextLimits | undefined, fraction = 1, messageRatio?: number,
  preferredInputTokens?: number): T {
  const inputBytes = limits?.contextLength ? conversationInputBytes(limits.contextLength, modelOutputReserve(limits, request.generation?.maxOutputTokens)) : 0;
  const recentResultBytes = Math.min(64 * 1024, Math.max(taskHistoryPolicy.maximumResultBytes, Math.floor(inputBytes / 8)));
  try { return fitTaskContextWithResultBudget(request, limits, fraction, messageRatio, preferredInputTokens, recentResultBytes); }
  catch (error) {
    if (recentResultBytes === taskHistoryPolicy.maximumResultBytes || !(error instanceof ModelError) || error.code !== 'input_limit') throw error;
    return fitTaskContextWithResultBudget(request, limits, fraction, messageRatio, preferredInputTokens, taskHistoryPolicy.maximumResultBytes);
  }
}

function fitTaskContextWithResultBudget<T extends Request>(request: T, limits: ModelContextLimits | undefined, fraction: number, messageRatio: number | undefined,
  preferredInputTokens: number | undefined, recentResultBytes: number): T {
  // Recovered pages need continuity across context-only calls. Scale their working
  // set to actual capacity; small or unknown models retain a smaller allowance.
  const recoveredBudget = limits?.contextLength ? Math.floor(conversationInputBytes(limits.contextLength, modelOutputReserve(limits, request.generation?.maxOutputTokens)) / 8) : 16 * 1024;
  const inspectionBudget = limits?.contextLength ? Math.min(64 * 1024,
    Math.floor(conversationInputBytes(limits.contextLength, modelOutputReserve(limits, request.generation?.maxOutputTokens)) / 2)) : 32 * 1024;
  request = projectInspectionBatch(request, inspectionBudget);
  request = projectTaskKnowledge(projectTaskHistory(request, recoveredBudget, recentResultBytes));
  const recoveringUnknownCapacity = !limits?.contextLength && !preferredInputTokens && fraction < 1;
  if (!limits?.contextLength && !preferredInputTokens && !recoveringUnknownCapacity) return request;
  const contextLength = limits?.contextLength ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(messageRatio) || !messageRatio || messageRatio <= 0) messageRatio = undefined;
  const output = modelOutputReserve(limits, request.generation?.maxOutputTokens);
  const requestBytes = (value: Request) => modelContextBytes(value, messageRatio);
  const fixedBytes = bytes({ ...request, messages: [] }) - 2;
  // Schemas and request options are unmeasured. Calibration cannot discount new tools.
  // A rejected request supplies a recovery ceiling, not an estimate of the router's model capacity.
  const budget = recoveringUnknownCapacity ? requestBytes(request) : messageRatio === undefined ? conversationInputBytes(contextLength, output)
    : fixedBytes + Math.max(0, (conversationInputTokens(contextLength, output) - fixedBytes * conversationContextPolicy.estimatedTokensPerByte) / messageRatio);
  const preferredBudget = preferredInputTokens ? preferredInputTokens / conversationContextPolicy.estimatedTokensPerByte : budget;
  if (fraction === 1 && requestBytes(request) <= Math.min(budget, preferredBudget)) return request;
  request={...request,messages:request.messages.map((message,index)=>index>1?projectInheritedContext(message,Math.max(256,Math.floor(Math.min(budget/3,preferredBudget/2)))):message)};
  const fail = () => new ModelError('input_limit', 'The model context cannot fit the task goal, instructions, native calls, fresh tool results and tool schemas. Load a larger context or choose a smaller task or model output allowance. Retained evidence has not been changed.');
  const parsed = request.messages.map(payload);
  const { groups, count } = taskToolGroups(request.messages);
  const recovered = retainedTaskEvidence(request.messages, recoveredBudget);
  const required = request.messages.map((message, i) => parsed[i] && requiredTaskResult(message, parsed[i]!,
    groups.get(message.tool_call_id ?? ''), count, recentResultBytes, recovered));
  const skeleton = request.messages.map((message, i) => {
    const value = parsed[i];
    if (!value || required[i]) return message;
    const receipt = message.role === 'tool' && (omittedHistoryEvidence(value) ?? omittedTaskReceipt(value));
    if (receipt) return { ...message, content: JSON.stringify(receipt) };
    if (message.role === 'tool' && message.tool_call_id && bytes(value) > budget * policy.maximumPreviewFraction) {
      const name = groups.get(message.tool_call_id)?.name;
      if (name && name !== 'read_task_history') {
        try { return { ...message, content: JSON.stringify(boundedModelToolResult(name, value, Math.max(1, Math.floor(budget * policy.maximumPreviewFraction)))) }; }
        catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; }
      }
    }
    // The coordinator appends its context last. Earlier user messages include the exact task goal.
    if (i === request.messages.length - 1 && message.role === 'user' && value.knowledge && value.clock) return { ...message, content: JSON.stringify({ ...value,
      knowledge: minimumKnowledgeContract(value.knowledge), previousMemoryInsights: undefined,
      taskEvidenceOmitted: true, retrieval: 'search_knowledge and inspect_knowledge by the supplied exact revision references' }) };
    return message;
  });
  const mandatoryBytes = requestBytes({ ...request, messages: skeleton });
  if (mandatoryBytes > budget) {
    const inspectionBytes = request.messages.reduce((total, message) => {
      const group = groups.get(message.tool_call_id ?? '');
      return total + (message.role === 'tool' && group?.index === count - 1 && group.name === 'inspect_knowledge' ? bytes(payload(message)) : 0);
    }, 0);
    const narrower = projectInspectionBatch(request, Math.max(0, inspectionBytes - (mandatoryBytes - budget)));
    if (requestBytes(narrower) < requestBytes(request)) return fitTaskContext(narrower, limits, fraction, messageRatio, preferredInputTokens);
    throw fail();
  }
  const workingBudget = Math.max(mandatoryBytes, Math.min(budget, preferredBudget));
  const optionalBudget = Math.max(0, workingBudget - mandatoryBytes) * fraction;
  const previewBudget = Math.max(1, Math.floor(optionalBudget * policy.maximumPreviewFraction));
  const messages = request.messages.map((message, i) => {
    const value = parsed[i];
    if (!value || required[i]) return message;
    if (skeleton[i] !== message && message.role === 'tool') return bytes(value) <= previewBudget ? message : skeleton[i]!;
    if (skeleton[i] !== message) {
      if (bytes(value) <= previewBudget) return message;
      try {
        const projected = object(boundedModelToolResult('search_knowledge', { ...value, originalRequest: undefined }, previewBudget, { preserveEntries: true }));
        return { ...message, content: JSON.stringify({ ...projected, originalRequest: value.originalRequest }) };
      }
      catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; return skeleton[i]!; }
    }
    if (message.role === 'tool' && message.tool_call_id && bytes(value) > previewBudget) {
      const name = groups.get(message.tool_call_id)?.name;
      if (name && name !== 'read_task_history') {
        try { return { ...message, content: JSON.stringify(boundedModelToolResult(name, value, previewBudget)) }; }
        catch (error) { if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error; }
      }
    }
    return message;
  });
  // Many small receipts can together exceed the allowance. Their full results remain durable.
  let projected = { ...request, messages };
  if (requestBytes(projected) > workingBudget) projected = { ...request, messages: skeleton };
  if (requestBytes(projected) > budget) throw fail();
  return projected;
}

export function smallerTaskContextFraction(current = 1): number | undefined { return nextOptionalContextFraction(current); }
export const semanticRepairMessage = `The model could not produce valid task tools after ${modelRepairPolicy.maximumConsecutiveRepairs} correction calls. Progress and evidence are retained. Choose another model or continue after correcting its configuration.`;
