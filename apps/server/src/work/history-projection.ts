import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { conversationContextPolicy } from '../models/context-budget.ts';
import { omittedHistoryEvidence, retainedTaskEvidence, taskToolGroups } from './tool-result-context.ts';
import { previewSourceBatch } from './source-preview.ts';
import { previewResearchReport } from './research-report-preview.ts';

export const taskHistoryPolicy = {
  // Keep two complete native tool groups and a recent working set of result bodies.
  recentNativeGroups: 2,
  // Preserve several complete turns before paying for a model-written handoff.
  minimumGroupsForHandoff: 8,
  recentResultTokens: 32 * 1024,
  // A single recent read must not occupy the entire working set. Full output is journaled.
  maximumResultBytes: 32 * 1024,
  previewCharacters: 8 * 1024,
  // Avoid changing history for a few small receipts with negligible savings.
  minimumReclaimedTokens: 8 * 1024,
  maximumReceiptStringCharacters: 256,
  maximumSourceFailureReceiptBytes: 2048,
} as const;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function unsettledSession(value: Record<string, unknown>) {
  const result = object(value.result), session = object(result?.session);
  return result?.released === false && typeof session?.id === 'string' && session.id.length <= taskHistoryPolicy.maximumReceiptStringCharacters
    && (session.state === 'running' || session.state === 'uncertain') ? { id: session.id, state: session.state } : undefined;
}

export function omittedTaskReceipt(value: Record<string, unknown>, sourcePreviewBytes = 2048) {
  if (typeof value.operationId !== 'string' || typeof value.outcome !== 'string' || !Object.hasOwn(value, 'result')) return undefined;
  const result = object(value.result), summary: Record<string, unknown> = {};
  if (value.outcome !== 'succeeded') {
    let remaining = 768;
    for (const key of ['error', 'stderr']) {
      if (typeof result?.[key] !== 'string' || !remaining) continue;
      const text = result[key].slice(0, remaining);
      summary[key] = text; remaining -= text.length;
    }
  }
  for (const key of ['path', 'hash', 'bytes', 'exitCode', 'truncated']) {
    const item = result?.[key];
    if (typeof item === 'number' || typeof item === 'boolean' || typeof item === 'string' && item.length <= taskHistoryPolicy.maximumReceiptStringCharacters) summary[key] = item;
  }
  const session = unsettledSession(value);
  if (session) {
    summary.session = session; summary.released = false;
    const cell = object(result?.cell);
    if (typeof cell?.id === 'string' && cell.id.length <= taskHistoryPolicy.maximumReceiptStringCharacters && cell.state === 'running') summary.cell = { id: cell.id, state: cell.state };
    if (typeof result?.hasMoreOutput === 'boolean') summary.hasMoreOutput = result.hasMoreOutput;
  }
  const receipt = { operationId: value.operationId, outcome: value.outcome, result: summary, resultOmitted: true,
    originalBytes: bytes(value), retrieval: { tool: 'read_task_history', operationId: value.operationId, offset: 0 } };
  const previousFailures = value.resultOmitted === true && Array.isArray(result?.failedSources);
  const failures = previousFailures ? (result!.failedSources as unknown[]).map(object).filter((source): source is Record<string, unknown> => Boolean(source))
    : Array.isArray(result?.sources) ? result.sources.map(object).filter((source): source is Record<string, unknown> => source?.ok === false) : [];
  const count = failures.length + (previousFailures && Number.isSafeInteger(result?.failedSourcesOmitted) && Number(result?.failedSourcesOmitted) >= 0 ? Number(result!.failedSourcesOmitted) : 0);
  if (count) {
    const retained: Record<string, unknown>[] = [];
    summary.failedSourceCount = count; summary.failedSources = retained; summary.failedSourcesOmitted = count;
    summary.partial = typeof result?.partial === 'boolean' ? result.partial : Array.isArray(result?.sources) && result.sources.some(source => object(source)?.ok === true);
    for (const failure of failures) {
      const entry: Record<string, unknown> = {};
      for (const key of ['requestedUrl', 'url']) if (typeof failure[key] === 'string' && (key !== 'url' || failure.url !== failure.requestedUrl)) entry[key] = failure[key];
      if (typeof failure.status === 'number') entry.status = failure.status;
      if (typeof failure.error === 'string') {
        let end = Math.min(failure.error.length, taskHistoryPolicy.maximumReceiptStringCharacters);
        if (/[\uD800-\uDBFF]/.test(failure.error[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(failure.error[end] ?? '')) end--;
        entry.error = failure.error.slice(0, end);
        if (end < failure.error.length || failure.errorTruncated === true) entry.errorTruncated = true;
      }
      retained.push(entry); summary.failedSourcesOmitted = count - retained.length;
      if (bytes(receipt) > taskHistoryPolicy.maximumSourceFailureReceiptBytes) {
        retained.pop(); summary.failedSourcesOmitted = count - retained.length;
      }
    }
  }
  if (result && (result.sourcePreview === true || Array.isArray(result.sources) && result.sources.some(source => object(source)?.ok === true))) {
    const preview = previewSourceBatch(result, sourcePreviewBytes);
    if (preview) Object.assign(summary, preview);
    if (typeof result.partial === 'boolean') summary.partial = result.partial;
  }
  return receipt;
}

function previewReceipt(value: Record<string, unknown>, message: ChatMessage, maximumBytes = taskHistoryPolicy.maximumResultBytes, adapter?: string) {
  if (adapter === 'research_web') {
    const report = previewResearchReport(value, message, maximumBytes);
    if (report) return report;
  }
  let receipt = omittedTaskReceipt(value);
  if (!receipt) return undefined;
  const result = object(value.result);
  if (Array.isArray(result?.sources)) {
    let low = 512, high = maximumBytes;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2), candidate = omittedTaskReceipt(value, middle)!;
      if (bytes({ ...message, content: JSON.stringify({ ...candidate, resultPreview: true }) }) <= maximumBytes) { receipt = candidate; low = middle + 1; }
      else high = middle - 1;
    }
  }
  const preview: Record<string, unknown> = {};
  let remaining = taskHistoryPolicy.previewCharacters;
  for (const key of ['error', 'stderr', 'text', 'stdout']) {
    if (typeof result?.[key] !== 'string' || !remaining) continue;
    const text = result[key] as string;
    let end = Math.min(remaining, text.length);
    if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end--;
    const fits = (length: number) => bytes({ ...message, content: JSON.stringify({ ...receipt, result: { ...receipt.result, ...preview, [key]: text.slice(0, length) }, resultPreview: true }) }) <= maximumBytes;
    if (!fits(end)) {
      let low = 0, high = end;
      while (low < high) { const middle = Math.ceil((low + high) / 2); if (fits(middle)) low = middle; else high = middle - 1; }
      end = low;
      if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end--;
    }
    preview[key] = text.slice(0, end); remaining -= end;
  }
  return { ...receipt, result: { ...receipt.result, ...preview }, resultPreview: true };
}

/** Project old successful result bodies; stored evidence and native provider continuations stay exact. */
export function projectTaskHistory<T extends { messages: ChatMessage[]; tools: ToolSchema[] }>(request: T, recoveredBudget?: number): T {
  if (!request.tools.some(tool => tool.function.name === 'read_task_history')) return request;
  const { groups, count: groupCount } = taskToolGroups(request.messages);
  const recovered = retainedTaskEvidence(request.messages, recoveredBudget);
  const recentBytes = taskHistoryPolicy.recentResultTokens / conversationContextPolicy.estimatedTokensPerByte;
  const minimumSavings = taskHistoryPolicy.minimumReclaimedTokens / conversationContextPolicy.estimatedTokensPerByte;
  const messages = [...request.messages];
  let retainedBytes = 0, reclaimedBytes = 0, boundedRecent = false;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role !== 'tool' || typeof message.content !== 'string' || !message.tool_call_id) continue;
    const group = groups.get(message.tool_call_id);
    if (!group || group.name === 'self_change_contract') continue;
    let value: Record<string, unknown> | undefined;
    try { value = object(JSON.parse(message.content)); } catch { continue; }
    if (!value || value.resultOmitted) continue;
    const history = group.name === 'read_task_history' ? omittedHistoryEvidence(value) : undefined;
    if (history) {
      if (recovered.has(message.tool_call_id) || group.index === groupCount - 1) continue;
      const projected = { ...message, content: JSON.stringify(history) };
      messages[index] = projected; reclaimedBytes += bytes(message) - bytes(projected);
      boundedRecent = true;
      continue;
    }
    if (value.outcome !== 'succeeded') continue;
    const receipt = omittedTaskReceipt(value);
    if (!receipt) continue;
    const originalBytes = bytes(message);
    if (originalBytes > taskHistoryPolicy.maximumResultBytes) {
      const preview = previewReceipt(value, message, group.index >= groupCount - taskHistoryPolicy.recentNativeGroups ? taskHistoryPolicy.maximumResultBytes : 12 * 1024, group.name);
      if (preview) {
        const projected = { ...message, content: JSON.stringify(preview) };
        messages[index] = projected; reclaimedBytes += originalBytes - bytes(projected);
        boundedRecent = true;
      }
      continue;
    }
    if (unsettledSession(value)) continue;
    retainedBytes += originalBytes;
    if (group.index >= groupCount - taskHistoryPolicy.recentNativeGroups || retainedBytes <= recentBytes) continue;
    const projected = { ...message, content: JSON.stringify(receipt) };
    const savings = originalBytes - bytes(projected);
    if (savings <= 0) continue;
    messages[index] = projected;
    reclaimedBytes += savings;
  }
  return reclaimedBytes >= minimumSavings || boundedRecent ? { ...request, messages } : request;
}
