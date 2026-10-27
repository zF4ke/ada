import type { ChatMessage } from '../models/request.ts';
import type { HistoryPage } from './history.ts';

/** Native calls identify which results the next model turn must consume. */
export function taskToolGroups(messages: ChatMessage[]) {
  const groups = new Map<string, { index: number; name: string; workIndex: number }>();
  let count = 0, workCount = 0;
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    const calls = message.tool_calls?.map(call => ({ id: call.id, name: call.function.name })) ??
      message.native?.output.filter(item => item.type === 'function_call').map(item => ({ id: String(item.call_id), name: String(item.name) })) ?? [];
    if (!calls.length) continue;
    if (calls.some(call => !evidenceContextTools.has(call.name))) workCount++;
    for (const call of calls) groups.set(call.id, { index: count, name: call.name, workIndex: workCount });
    count++;
  }
  return { groups, count, workCount };
}

const evidenceContextTools = new Set(['read_task_history', 'inspect_knowledge', 'select_knowledge', 'search_knowledge',
  'read_skill', 'list_skills', 'self_change_contract', 'inspect_self_change', 'inspect_task_coordination', 'runtime_state']);
export const recoveredEvidencePolicy = { maximumBodies: 8, maximumBytes: 64 * 1024, maximumWorkAge: 8 } as const;

/** A small working set keeps explicitly recovered evidence usable across context-only turns. */
export function retainedTaskEvidence(messages: ChatMessage[], maximumBytes: number = recoveredEvidencePolicy.maximumBytes) {
  const { groups, workCount } = taskToolGroups(messages), retained = new Set<string>(), seen = new Set<string>();
  let size = 0;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!, id = message.tool_call_id, group = id && groups.get(id);
    if (message.role !== 'tool' || !id || !group || group.name !== 'read_task_history' ||
      workCount - group.workIndex > recoveredEvidencePolicy.maximumWorkAge || typeof message.content !== 'string') continue;
    let value: Record<string, unknown>;
    try { value = JSON.parse(message.content); } catch { continue; }
    if (!value || typeof value !== 'object' || !omittedHistoryEvidence(value)) continue;
    const key = JSON.stringify([value.operationId, value.attemptId, value.hash, value.offset]);
    if (seen.has(key)) continue;
    seen.add(key);
    const bytes = Buffer.byteLength(value.content as string);
    if (retained.size >= recoveredEvidencePolicy.maximumBodies || size + bytes > Math.min(maximumBytes, recoveredEvidencePolicy.maximumBytes)) continue;
    retained.add(id); size += bytes;
  }
  return retained;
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
  group: { index: number; name: string } | undefined, count: number, maximumResultBytes: number, retained?: Set<string>) {
  if (message.role !== 'tool' || !group) return false;
  // Source adoption depends on this contract throughout the task.
  if (group.name === 'self_change_contract') return true;
  if (message.tool_call_id && retained?.has(message.tool_call_id)) return true;
  if (group.index !== count - 1) return false;
  // History already bounds each slice. Never replace a fresh recovery read with another lookup.
  return group.name === 'read_task_history' || Buffer.byteLength(JSON.stringify(value)) <= maximumResultBytes;
}
