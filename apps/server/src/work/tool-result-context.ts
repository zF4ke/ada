import type { ChatMessage } from '../models/request.ts';
import type { HistoryPage } from './history.ts';

/** Native calls identify which results the next model turn must consume. */
export function taskToolGroups(messages: ChatMessage[]) {
  const groups = new Map<string, { index: number; name: string }>();
  let count = 0;
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    const calls = message.tool_calls?.map(call => ({ id: call.id, name: call.function.name })) ??
      message.native?.output.filter(item => item.type === 'function_call').map(item => ({ id: String(item.call_id), name: String(item.name) })) ?? [];
    if (!calls.length) continue;
    for (const call of calls) groups.set(call.id, { index: count, name: call.name });
    count++;
  }
  return { groups, count };
}

/** A history slice refers to the original observation, not a new execution receipt. */
export function omittedHistoryEvidence(value: Record<string, unknown>) {
  if (value.kind !== 'evidence' || typeof value.operationId !== 'string' || typeof value.attemptId !== 'string' ||
    typeof value.hash !== 'string' || !Number.isSafeInteger(value.offset) || typeof value.content !== 'string' ||
    value.nextOffset !== null && !Number.isSafeInteger(value.nextOffset)) return undefined;
  const { operationId, attemptId, hash, offset, nextOffset } = value as Extract<HistoryPage, { kind: 'evidence' }>;
  return { kind: 'evidence_reference', operationId, attemptId, hash, offset, nextOffset, resultOmitted: true,
    retrieval: { tool: 'read_task_history', operationId, offset, hash } };
}

export function requiredTaskResult(message: ChatMessage, value: Record<string, unknown>,
  group: { index: number; name: string } | undefined, count: number, maximumResultBytes: number) {
  if (message.role !== 'tool' || !group) return false;
  // Source adoption depends on this contract throughout the task.
  if (group.name === 'self_change_contract') return true;
  if (group.index !== count - 1) return false;
  // History already bounds each slice. Never replace a fresh recovery read with another lookup.
  return group.name === 'read_task_history' || Buffer.byteLength(JSON.stringify(value)) <= maximumResultBytes;
}
