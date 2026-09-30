import Ajv from 'ajv';
import type { ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { ModelError, ToolProposalError, number, object } from './json.ts';
import { readSse } from './sse.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
export type { ChatMessage, ToolSchema } from './request.ts';

import { unknownUsage, type ModelStreamEvent } from './stream.ts';
export { unknownUsage, mergeUsage, type ModelStreamEvent } from './stream.ts';
export function parseUsage(value: unknown): ModelUsage {
  const raw = object(value), cost = number(raw.cost);
  const native = Object.fromEntries(['prompt_tokens', 'completion_tokens', 'cost'].filter(key => typeof raw[key] === 'number' || typeof raw[key] === 'string' && String(raw[key]).length <= 128).map(key => [key, raw[key]]));
  return { inputTokens: number(raw.prompt_tokens), outputTokens: number(raw.completion_tokens), cost, accounting: cost === null ? 'unknown' : 'observed', native };
}
class ShortEmbeddingBatch extends ModelError {
  constructor(readonly usage: ModelUsage) { super('invalid_embedding', 'The embedding response omitted one or more inputs.'); }
}
function sumEmbeddingUsage(usages: ModelUsage[]): ModelUsage {
  const sum = (field: 'inputTokens' | 'outputTokens' | 'cost') => usages.every(usage => usage[field] !== null)
    ? usages.reduce((total, usage) => total + usage[field]!, 0) : null;
  const cost = sum('cost');
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cost, accounting: cost === null ? 'unknown' : 'observed' };
}
function responseError(status: number, retryAfter: string | null = null): ModelError {
  const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
  const date = retryAfter ? Date.parse(retryAfter) : NaN;
  const parsedDelay = seconds !== null ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
  const delay = parsedDelay !== undefined && Number.isSafeInteger(parsedDelay) ? parsedDelay : undefined;
  const code = status === 401 || status === 403 ? 'authentication' : status === 402 ? 'credit_exhausted' : status === 429 ? 'rate_limited' : 'provider_error';
  return new ModelError(code, status === 401 || status === 403 ? 'Check your OpenRouter API key.' : status === 402 ? 'OpenRouter credits are unavailable.' : status === 429 ? 'This route is rate limited. Try again later.' : `The model provider returned HTTP ${status}.`, status >= 500 || status === 429 && delay !== undefined, delay);
}

/** A direct model transport. Produces tool proposals and never executes them. */
export class OpenRouter {
  constructor(private readonly transport: typeof fetch = fetch) {}
  async *chat(request: { model: string; messages: ChatMessage[]; provider: Record<string, unknown>; tools?: ToolSchema[]; toolChoice?: 'required' }, key: string, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    if (request.messages.some(message => message.native)) throw new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
    const validators = new Map((request.tools ?? []).map(tool => [tool.function.name, new Ajv({ allErrors: true, strict: false }).compile(tool.function.parameters)]));
    const response = await this.transport('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-OpenRouter-Title': 'Ada' },
      body: JSON.stringify({ ...request, toolChoice: undefined, ...(request.toolChoice ? { tool_choice: request.toolChoice } : {}), stream: true, stream_options: { include_usage: true }, plugins: [], service_tier: 'default',
        ...(request.tools?.length ? {} : { tools: undefined }) }), signal, redirect: 'error',
    }).catch(error => { if (signal.aborted) throw error; throw new ModelError('connection_lost', 'OpenRouter could not connect. Ada will retry.', true); });
    if (!response.ok) { await response.body?.cancel(); throw responseError(response.status, response.headers.get('retry-after')); }
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new ModelError('invalid_stream', 'The provider did not return an event stream.');
    let id: string | undefined, text = '', refusal = '', reasoningText = '', finish: string | undefined, nativeFinish: string | undefined, done = false;
    const reasoning: unknown[] = [];
    const calls = new Map<number, { id: string; name: string; arguments: string }>();
    try { for await (const data of readSse(response.body)) {
      if (data === '[DONE]') { done = true; break; }
      let frame: Record<string, unknown>;
      try { frame = object(JSON.parse(data)); } catch { throw new ModelError('invalid_stream', 'The provider sent an invalid event.'); }
      if (frame.error) {
        const error = object(frame.error);
        throw new ModelError('provider_error', `The provider interrupted this response${typeof error.code === 'number' ? ` (${error.code})` : ''}.`, error.code === 429 || typeof error.code === 'number' && error.code >= 500);
      }
      if (typeof frame.id === 'string') {
        if (id && id !== frame.id) throw new ModelError('invalid_stream', 'The provider changed response identity.');
        if (!id) { id = frame.id; yield { kind: 'identity', id }; }
      }
      if (frame.usage) yield { kind: 'usage', usage: parseUsage(frame.usage) };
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
        if (finish && (delta.refusal || delta.reasoning || (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length))) throw new ModelError('invalid_stream', 'Response data arrived after termination.');
        if (typeof delta.refusal === 'string') refusal += delta.refusal;
        if (typeof delta.reasoning === 'string') reasoningText += delta.reasoning;
        // OpenRouter documents continuation as the complete, ordered chunk sequence.
        if (Array.isArray(delta.reasoning_details)) reasoning.push(...delta.reasoning_details);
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
        }
        if (typeof choice.finish_reason === 'string') {
          if (finish && finish !== choice.finish_reason) throw new ModelError('invalid_stream', 'Conflicting termination reasons.');
          finish = choice.finish_reason;
        }
        if (typeof choice.native_finish_reason === 'string') nativeFinish = choice.native_finish_reason;
      }
    } } catch (error) { if (signal.aborted || error instanceof ModelError) throw error; throw new ModelError('connection_lost', 'OpenRouter disconnected before the response completed. Ada will retry.', true); }
    if (!done || !id || !finish) throw new ModelError('incomplete_stream', 'The response ended before completion. Partial output is retained.', true);
    if (!['stop', 'tool_calls', 'length', 'content_filter'].includes(finish)) throw new ModelError('invalid_stream', 'Unsupported response termination.');
    const tools: { id: string; name: string; arguments: Record<string, unknown> }[] = [];
    if (!refusal && finish === 'tool_calls') {
      if (!calls.size) throw new ModelError('invalid_tool', 'The provider ended without its proposed tools.');
      const identities = new Set<string>();
      for (const call of calls.values()) {
        const tool = /^[a-zA-Z0-9_-]{1,64}$/.test(call.name) ? call.name : '(invalid name)';
        if (!call.id || identities.has(call.id)) throw new ToolProposalError({ kind: 'identity', tool, issues: [] });
        identities.add(call.id);
        let args: Record<string, unknown>;
        try { args = object(JSON.parse(call.arguments)); } catch { throw new ToolProposalError({ kind: 'json', tool, issues: [] }); }
        const validate = validators.get(call.name);
        if (!validate) throw new ToolProposalError({ kind: 'unknown_tool', tool, issues: [] });
        if (!validate(args)) throw new ToolProposalError({ kind: 'schema', tool,
          issues: (validate.errors ?? []).slice(0, 16).map(error => ({ path: error.instancePath.slice(0, 512), schema: error.schemaPath.slice(0, 512), keyword: error.keyword, message: (error.message ?? 'Schema mismatch.').slice(0, 512) })) });
        tools.push({ id: call.id, name: call.name, arguments: args });
      }
    } else if (!refusal && finish === 'stop' && calls.size) throw new ModelError('invalid_tool', 'Tools arrived without a tool-call termination.');
    yield { kind: 'result', status: refusal || finish === 'content_filter' ? 'refused' : finish === 'length' ? 'limited' : 'complete', tools, finishReason: finish, nativeFinishReason: nativeFinish,
      continuation: { role: 'assistant', content: text || null, ...(refusal ? { refusal } : {}),
        ...(reasoningText ? { reasoning: reasoningText } : {}),
        ...(reasoning.length ? { reasoning_details: reasoning } : {}),
        ...(calls.size ? { tool_calls: [...calls.values()].map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) } : {}) } };
  }
  async usage(id: string, key: string, signal: AbortSignal) {
    const response = await this.transport(`https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal,
    });
    if (!response.ok) throw responseError(response.status, response.headers.get('retry-after'));
    const data = object(object(await response.json()).data);
    if (data.id !== id) throw new ModelError('invalid_accounting', 'Usage did not match this model response.');
    return parseUsage({ prompt_tokens: data.native_tokens_prompt ?? data.tokens_prompt,
      completion_tokens: data.native_tokens_completion ?? data.tokens_completion, cost: data.total_cost });
  }
  async embed(request: { model: string; input: string[]; dimensions: number; generation: string; provider: Record<string, unknown> }, key: string, signal: AbortSignal) {
    if (!request.input.length || !Number.isSafeInteger(request.dimensions) || request.dimensions < 1 || !request.generation) throw new ModelError('invalid_embedding', 'Invalid embedding configuration.');
    await validateEmbeddingInWorker(request.input, signal);
    signal.throwIfAborted();
    const send = async (input: string[]) => {
      const response = await this.transport('https://openrouter.ai/api/v1/embeddings', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-OpenRouter-Title': 'Ada' },
        body: JSON.stringify({ model: request.model, input, dimensions: request.dimensions, encoding_format: 'float', provider: request.provider }), signal, redirect: 'error',
      });
      if (!response.ok) throw responseError(response.status);
      const body = object(await response.json());
      const responseModel = body.model;
      const acceptedModels = new Set([request.model, request.model.split('/').at(-1)]);
      if (body.error || typeof responseModel !== 'string' || !acceptedModels.has(responseModel) || !Array.isArray(body.data)) throw new ModelError('invalid_embedding', 'The embedding response did not match the request.');
      const vectors: number[][] = Array.from({ length: input.length });
      for (const raw of body.data) {
        const row = object(raw), index = row.index, vector = row.embedding;
        if (!Number.isSafeInteger(index) || Number(index) < 0 || Number(index) >= vectors.length || vectors[Number(index)] ||
            !Array.isArray(vector) || vector.length !== request.dimensions || !vector.every(value => typeof value === 'number' && Number.isFinite(value))) {
          throw new ModelError('invalid_embedding', 'Embedding dimensions or indices did not match the configured generation.');
        }
        vectors[Number(index)] = vector;
      }
      for (const vector of vectors) if (!vector) throw new ShortEmbeddingBatch(body.usage ? parseUsage(body.usage) : unknownUsage());
      return { vectors, usage: body.usage ? parseUsage(body.usage) : unknownUsage() };
    };
    try {
      const batch = await send(request.input);
      return { model: request.model, generation: request.generation, dimensions: request.dimensions, vectors: batch.vectors, usage: batch.usage };
    } catch (error) {
      // A short batch (dropped inputs) retries per item so one bad input cannot sink the rest.
      if (!(error instanceof ShortEmbeddingBatch) || request.input.length < 2) throw error;
      const vectors: number[][] = [];
      const usages: ModelUsage[] = [error.usage];
      for (const [index, text] of request.input.entries()) {
        signal.throwIfAborted();
        try {
          const single = await send([text]);
          if (!single.vectors[0]) throw new ModelError('invalid_embedding', `Embedding item ${index} returned no vector.`);
          vectors.push(single.vectors[0]);
          usages.push(single.usage);
        } catch (retry) {
          throw new ModelError('invalid_embedding', `Embedding item ${index} failed${retry instanceof Error ? `: ${retry.message}` : '.'}`);
        }
      }
      return { model: request.model, generation: request.generation, dimensions: request.dimensions, vectors, usage: sumEmbeddingUsage(usages) };
    }
  }
}
import { validateEmbeddingInWorker } from '../text-processing.ts';
