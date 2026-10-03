import type { ChatMessage, ToolSchema } from '../models/request.ts';

export const compactContextTool: ToolSchema = { type: 'function', function: { name: 'compact_task_context',
  description: 'Replace working conversation history with a concise task handoff. Durable operations remain available through read_task_history. References must be operationId values from that tool or execution results, never memory record, revision, offer, or attempt IDs. Use an empty references array when no operation IDs are known. Keep the unresolved plan, constraints, findings, failures and uncertainty. This note is not proof of completion or a new owner instruction. Call alone.',
  parameters: { type: 'object', additionalProperties: false, required: ['note', 'nextSteps', 'references'], properties: {
    note: { type: 'string', minLength: 1, maxLength: 18000 },
    nextSteps: { type: 'array', maxItems: 30, items: { type: 'string', minLength: 1, maxLength: 1000 } },
    references: { type: 'array', uniqueItems: true, maxItems: 100, items: { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' } },
  } },
} };

export function contextPressure(request: { messages: ChatMessage[]; tools: ToolSchema[] }, window: number | undefined, observations: { bytes: number; tokens: number; scope?: string | null }[]) {
  if (!window || !Number.isFinite(window) || window <= 0) return false;
  // Only explicitly measured single-request usage may calibrate context size.
  // Billing totals can include several internal turns or repair calls.
  const ratios = observations.filter(item => item.scope === 'request' && item.bytes > 0 && item.tokens > 0).map(item => item.tokens / item.bytes);
  const ratio = ratios.length ? Math.max(.25, ...ratios) * 1.25 : .5;
  return Buffer.byteLength(JSON.stringify(request)) * ratio > window * .75;
}

export function contextHandoff(args: Record<string, unknown>, previous: ChatMessage[]): ChatMessage {
  if (typeof args.note !== 'string' || !args.note.trim() || args.note.length > 18000 || !Array.isArray(args.nextSteps) || args.nextSteps.length > 30 || args.nextSteps.some(item => typeof item !== 'string' || !item.trim() || item.length > 1000) ||
    !Array.isArray(args.references) || args.references.length > 100 || args.references.some(item => typeof item !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item))) throw new Error('The context handoff is incomplete.');
  const message: ChatMessage = { role: 'assistant', content: JSON.stringify({ workingContext: { note: args.note, nextSteps: args.nextSteps, references: args.references }, earlierOperations: 'read_task_history' }) };
  if (Buffer.byteLength(JSON.stringify(message)) >= Buffer.byteLength(JSON.stringify(previous)) * .7) throw new Error('The handoff did not reduce working context enough. Keep a shorter plan and references to earlier evidence.');
  return message;
}
