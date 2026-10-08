import type { ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { ModelError, object } from './json.ts';
import { chatCompletions } from './chat-completions.ts';
import { openRouterTools } from './openrouter-tool-schema.ts';
import { parseUsage } from './chat-completions-stream.ts';
export { parseUsage } from './chat-completions-stream.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
export type { ChatMessage, ToolSchema } from './request.ts';

import { unknownUsage, type ModelStreamEvent } from './stream.ts';
export { unknownUsage, mergeUsage, type ModelStreamEvent } from './stream.ts';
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
  return new ModelError(code, status === 401 || status === 403 ? 'Check your OpenRouter API key.' : status === 402 ? 'OpenRouter credits are unavailable.' : status === 429 ? 'This route is rate limited. Ada will retry automatically.' : `The model provider returned HTTP ${status}.`, status >= 500 || status === 429, delay);
}

/** A direct model transport. Produces tool proposals and never executes them. */
export class OpenRouter {
  constructor(private readonly transport: typeof fetch = fetch) {}
  async *chat(request: { model: string; messages: ChatMessage[]; provider: Record<string, unknown>; tools?: ToolSchema[]; toolChoice?: 'required' }, key: string, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    if (request.messages.some(message => message.local)) throw new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
    yield* chatCompletions(this.transport, request, signal, {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-OpenRouter-Title': 'Ada' },
      parameters: { provider: request.provider, plugins: [], service_tier: 'default' },
      connectionMessage: 'OpenRouter could not connect. Ada will retry.',
      disconnectedMessage: 'OpenRouter disconnected before the response completed. Ada will retry.',
      responseError,
      providerTools: openRouterTools,
    });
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
