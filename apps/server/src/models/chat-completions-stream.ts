import type { ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { ModelError, number, object } from './json.ts';
import { readSse } from './sse.ts';
import type { ModelStreamEvent } from './stream.ts';
import { validateToolProposals, type compileToolValidators } from './tool-proposals.ts';
import { visibleThinking } from './visible-thinking.ts';
import { retainRejectedToolContinuation } from './rejected-tool-continuation.ts';

export function parseUsage(value: unknown): ModelUsage {
  const raw = object(value), cost = number(raw.cost);
  const native = Object.fromEntries(['prompt_tokens', 'completion_tokens', 'cost'].filter(key => typeof raw[key] === 'number' || typeof raw[key] === 'string' && String(raw[key]).length <= 128).map(key => [key, raw[key]]));
  const details = raw.prompt_tokens_details && typeof raw.prompt_tokens_details === 'object' ? raw.prompt_tokens_details as Record<string, unknown> : {};
  const cached = number(details.cached_tokens), written = number(details.cache_write_tokens);
  return { inputTokens: number(raw.prompt_tokens), outputTokens: number(raw.completion_tokens),
    ...(cached !== null && Number.isSafeInteger(cached) && cached >= 0 ? { cachedInputTokens: cached } : {}),
    ...(written !== null && Number.isSafeInteger(written) && written >= 0 ? { cacheWriteInputTokens: written } : {}),
    cost, accounting: cost === null ? 'unknown' : 'observed', native };
}

const joinable: Record<string, 'text' | 'summary'> = { 'reasoning.text': 'text', 'reasoning.summary': 'summary' };
/** A signed block is complete, so a following piece starts a new detail. */
export function appendReasoningDetail(details: unknown[], detail: unknown) {
  const last = details.at(-1) as Record<string, unknown> | undefined, next = detail as Record<string, unknown> | null;
  const field = next && typeof next === 'object' ? joinable[String(next.type)] : undefined;
  const same = (key: string) => last![key] === next![key];
  if (!field || !last || typeof last !== 'object' || last.signature || !same('type') || !same('index') || !same('format') || !same('id')
    || typeof last[field] !== 'string' || typeof next![field] !== 'string'
    || Object.keys(next!).some(key => !['type', 'index', 'format', 'id', 'signature', field].includes(key))) { details.push(detail); return; }
  details[details.length - 1] = { ...last, [field]: (last[field] as string) + (next![field] as string), ...(next!.signature ? { signature: next!.signature } : {}) };
}

export async function* readChatCompletions(body: ReadableStream<Uint8Array>, signal: AbortSignal, options: {
  validators: ReturnType<typeof compileToolValidators>; reasoningContent?: boolean; disconnectedMessage: string;
  streamError?: (error: unknown) => ModelError | undefined;
}): AsyncGenerator<ModelStreamEvent> {
  let id: string | undefined, servedModel: string | undefined, text = '', refusal = '', reasoningText = '', finish: string | undefined, nativeFinish: string | undefined, done = false;
  const reasoning: unknown[] = [];
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  try { for await (const data of readSse(body, signal)) {
    if (data === '[DONE]') { done = true; break; }
    let frame: Record<string, unknown>;
    try { frame = object(JSON.parse(data)); } catch { throw new ModelError('invalid_stream', 'The provider sent an invalid event.'); }
    if (typeof frame.model === 'string' && frame.model.length > 0 && frame.model.length <= 256) {
      if (servedModel && servedModel !== frame.model) throw new ModelError('invalid_stream', 'The provider changed model identity.');
      servedModel = frame.model;
    }
    if (frame.error) {
      const classified = options.streamError?.(frame.error);
      if (classified) throw classified;
      const error = object(frame.error);
      throw new ModelError('provider_error', `The provider interrupted this response${typeof error.code === 'number' ? ` (${error.code})` : ''}.`, error.code === 429 || typeof error.code === 'number' && error.code >= 500);
    }
    if (typeof frame.id === 'string') {
      if (id && id !== frame.id) throw new ModelError('invalid_stream', 'The provider changed response identity.');
      if (!id) { id = frame.id; yield { kind: 'identity', id }; }
    }
    if (frame.usage) {
      const usage = parseUsage(frame.usage);
      yield { kind: 'usage', usage: { ...usage, ...(usage.inputTokens !== null ? { inputScope: 'request' as const } : {}) } };
    }
    const choices = frame.choices;
    if (!Array.isArray(choices)) continue;
    for (const value of choices) {
      const choice = object(value);
      if (choice.index !== 0) throw new ModelError('invalid_stream', 'Unexpected response choice.');
      const delta = choice.delta ? object(choice.delta) : {};
      if (typeof delta.content === 'string' && delta.content) {
        if (finish) throw new ModelError('invalid_stream', 'Content arrived after termination.');
        text += delta.content; yield { kind: 'text', text: delta.content };
      }
      if (finish && (delta.refusal || delta.reasoning || delta.reasoning_content || (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length))) throw new ModelError('invalid_stream', 'Response data arrived after termination.');
      if (typeof delta.refusal === 'string') refusal += delta.refusal;
      if (typeof delta.reasoning === 'string') reasoningText += delta.reasoning;
      if (options.reasoningContent && typeof delta.reasoning_content === 'string') reasoningText += delta.reasoning_content;
      if (delta.reasoning || options.reasoningContent && delta.reasoning_content || Array.isArray(delta.reasoning_details) && delta.reasoning_details.length) yield { kind: 'progress', phase: 'reasoning' };
      const thinking = visibleThinking(delta, options.reasoningContent);
      if (thinking) yield { kind: 'thinking', text: thinking.text, thinkingKind: thinking.kind };
      // OpenRouter documents continuation as the complete, ordered chunk sequence. Some providers stream
      // one detail per token, so adjacent pieces of one text block are joined; order and content are kept.
      if (Array.isArray(delta.reasoning_details)) for (const detail of delta.reasoning_details) appendReasoningDetail(reasoning, detail);
      for (const rawCall of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
        if (finish) throw new ModelError('invalid_stream', 'Tool data arrived after termination.');
        const call = object(rawCall), index = call.index;
        if (!Number.isSafeInteger(index) || Number(index) < 0) throw new ModelError('invalid_stream', 'Invalid tool index.');
        const current = calls.get(Number(index)) ?? { id: '', name: '', arguments: '' };
        if (typeof call.id === 'string') { if (current.id && current.id !== call.id) throw new ModelError('invalid_stream', 'Tool identity changed.'); current.id = call.id; }
        const fn = call.function ? object(call.function) : {};
        if (typeof fn.name === 'string') current.name += fn.name;
        if (typeof fn.arguments === 'string') current.arguments += fn.arguments;
        if (current.arguments.length > 4_000_000) throw new ModelError('invalid_stream', 'Tool arguments exceeded the transport limit.');
        calls.set(Number(index), current);
        yield { kind: 'progress', phase: 'tool-proposal' };
      }
      if (typeof choice.finish_reason === 'string') {
        if (finish && finish !== choice.finish_reason) throw new ModelError('invalid_stream', 'Conflicting termination reasons.');
        finish = choice.finish_reason;
      }
      if (typeof choice.native_finish_reason === 'string') nativeFinish = choice.native_finish_reason;
    }
  } } catch (error) { if (signal.aborted || error instanceof ModelError) throw error; throw new ModelError('connection_lost', options.disconnectedMessage, true); }
  if (!done || !id || !finish) throw new ModelError('incomplete_stream', 'The response ended before completion. Partial output is retained.', true);
  if (!['stop', 'tool_calls', 'length', 'content_filter'].includes(finish)) throw new ModelError('invalid_stream', 'Unsupported response termination.');
  const continuation = { role: 'assistant', content: text || null, ...(refusal ? { refusal } : {}),
    ...(reasoningText ? { reasoning: reasoningText } : {}),
    ...(reasoning.length ? { reasoning_details: reasoning } : {}),
    ...(calls.size ? { tool_calls: [...calls.values()].map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) } : {}) };
  let tools: ReturnType<typeof validateToolProposals>;
  try { tools = validateToolProposals([...calls.values()], finish, refusal, options.validators); }
  catch (error) { throw retainRejectedToolContinuation(error, continuation, [...calls.values()]); }
  yield { kind: 'result', status: refusal || finish === 'content_filter' ? 'refused' : finish === 'length' ? 'limited' : 'complete', tools, finishReason: finish, nativeFinishReason: nativeFinish,
    ...(servedModel ? { servedModel } : {}),
    continuation };
}
