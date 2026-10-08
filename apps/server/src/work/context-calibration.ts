import { createHash } from 'node:crypto';
import type { ModelAttempt, ModelRoute } from '../../../../packages/protocol/src/models.ts';
import type { ChatMessage } from '../models/request.ts';
import type { ModelContextLimits } from '../models/context-limits.ts';
import { conversationContextPolicy } from '../models/context-budget.ts';

export const taskMeasurementPolicy = { minimumTokensPerMessageByte: 0.25, measuredTokenMargin: 1.25,
  maximumTasks: 32, maximumSamples: 8, maximumAgeMilliseconds: 300000 } as const;
export type TaskMeasurementScope = { model: string; route?: ModelRoute; local?: unknown; limits?: ModelContextLimits; messages: ChatMessage[] };
const digest = (scope: TaskMeasurementScope) => createHash('sha256').update(JSON.stringify({ model: scope.model, route: scope.route,
  local: scope.local, limits: scope.limits, instructions: scope.messages.filter(message => message.role === 'system') })).digest('hex');

/** Recent exact-request usage calibrates messages only. New tool schemas always keep the fallback estimate. */
export class TaskContextMeasurements {
  private readonly tasks = new Map<string, { key: string; samples: { at: number; ratio: number }[] }>();
  forget(taskId: string) { this.tasks.delete(taskId); }
  ratio(taskId: string, scope: TaskMeasurementScope, now = Date.now()): number | undefined {
    if (scope.route?.routing === 'free-models') { this.tasks.delete(taskId); return undefined; }
    const item = this.tasks.get(taskId);
    if (!item || item.key !== digest(scope)) { this.tasks.delete(taskId); return undefined; }
    item.samples = item.samples.filter(sample => now - sample.at <= taskMeasurementPolicy.maximumAgeMilliseconds);
    if (!item.samples.length) { this.tasks.delete(taskId); return undefined; }
    return Math.max(taskMeasurementPolicy.minimumTokensPerMessageByte, ...item.samples.map(sample => sample.ratio)) * taskMeasurementPolicy.measuredTokenMargin;
  }
  record(taskId: string, scope: TaskMeasurementScope, request: { id: string; messages: ChatMessage[] }, result: ModelAttempt, now = Date.now()) {
    if (scope.route?.routing === 'free-models') { this.tasks.delete(taskId); return; }
    const tokens = result.usage.inputTokens, messageBytes = Buffer.byteLength(JSON.stringify(request.messages));
    if (result.id !== request.id || result.usage.inputScope !== 'request' || !Number.isFinite(tokens) || !tokens || tokens <= 0 || !messageBytes || result.model !== scope.model ||
      JSON.stringify(result.route?.configuration) !== JSON.stringify(scope.route) || JSON.stringify(result.route?.local) !== JSON.stringify(scope.local)) return;
    const key = digest(scope), previous = this.tasks.get(taskId);
    const samples = previous?.key === key ? previous.samples : [];
    samples.push({ at: now, ratio: tokens / messageBytes });
    this.tasks.delete(taskId); this.tasks.set(taskId, { key, samples: samples.slice(-taskMeasurementPolicy.maximumSamples) });
    while (this.tasks.size > taskMeasurementPolicy.maximumTasks) this.tasks.delete(this.tasks.keys().next().value!);
  }
}

export function estimatedTaskInputTokens(request: { messages: ChatMessage[]; tools: unknown[] }, messageRatio?: number) {
  if (messageRatio !== undefined && (!Number.isFinite(messageRatio) || messageRatio <= 0)) throw new RangeError('Invalid task message token estimate.');
  const messageBytes = Buffer.byteLength(JSON.stringify(request.messages)), fixedBytes = Buffer.byteLength(JSON.stringify({ ...request, messages: [] })) - 2;
  return messageBytes * (messageRatio ?? conversationContextPolicy.estimatedTokensPerByte) + fixedBytes * conversationContextPolicy.estimatedTokensPerByte;
}
