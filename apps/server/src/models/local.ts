import { localChoice, type LocalModelConfiguration, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { localGenerationProfiles, localGenerationParameters, type LocalGenerationProfile } from '../../../../packages/protocol/src/local-generation.ts';
import { localModelLimits, localModelDefaults } from '../../../../packages/protocol/src/local-model-settings.ts';
import { ModelError, object } from './json.ts';
import { chatCompletions } from './chat-completions.ts';
import { localResponseError, localStreamError } from './local-error.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import type { ModelStreamEvent } from './stream.ts';

const localDiscoveryPolicy = { timeoutMs: 3000 } as const;

export function validateLocalConfiguration(raw: unknown): LocalModelConfiguration {
  const value = object(raw);
  let url: URL;
  try { url = new URL(String(value.baseUrl)); } catch { throw new ModelError('invalid_configuration', 'Enter the local server URL ending in /v1.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || !/^\/v1\/?$/.test(url.pathname)) {
    throw new ModelError('invalid_configuration', 'Use http://127.0.0.1:<port>/v1 or http://[::1]:<port>/v1 on the Ada server PC.');
  }
  if (typeof value.model !== 'string' || !value.model.trim() || value.model.length > localModelLimits.maxModelIdCharacters || /[\x00-\x1f\x7f]/.test(value.model) ||
      !Number.isSafeInteger(value.contextLength) || Number(value.contextLength) < localModelLimits.minContext || Number(value.contextLength) > localModelLimits.maxContext ||
      !Number.isSafeInteger(value.maxOutputTokens) || Number(value.maxOutputTokens) < localModelLimits.minOutput || Number(value.maxOutputTokens) >= Number(value.contextLength) || typeof value.images !== 'boolean') {
    throw new ModelError('invalid_configuration', 'Choose a model ID and valid context and output token limits.');
  }
  if (value.generationProfile !== undefined && !localGenerationProfiles.some(profile => profile.id === value.generationProfile)) {
    throw new ModelError('invalid_configuration', 'Choose an available local generation profile.');
  }
  return { baseUrl: url.href.replace(/\/$/, ''), model: value.model.trim(), contextLength: Number(value.contextLength), maxOutputTokens: Number(value.maxOutputTokens), images: value.images,
    ...(value.generationProfile !== undefined ? { generationProfile: value.generationProfile as LocalGenerationProfile } : {}) };
}

export function localMetadata(configuration?: LocalModelConfiguration): ModelMetadata {
  return { id: localChoice.id, name: configuration?.model ?? localChoice.name, observedAt: '', intelligence: null,
    modalities: configuration?.images ? ['text', 'image'] : ['text'], endpoints: configuration ? [{ provider: 'local', name: 'Local server',
      price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: ['tools'], contextLength: configuration.contextLength }] : [] };
}

/** Direct inference only. Ada validates and executes the returned proposals. */
export class LocalModels {
  constructor(private readonly transport: typeof fetch = fetch) {}
  async discover(baseUrl: string, signal?: AbortSignal): Promise<string[]> {
    const checked = validateLocalConfiguration(localModelDefaults({ baseUrl, model: 'discovery' }));
    const response = await this.transport(`${checked.baseUrl}/models`, { redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(localDiscoveryPolicy.timeoutMs), ...(signal ? [signal] : [])]) });
    if (!response.ok) { await response.body?.cancel(); throw new ModelError('local_unavailable', `The local server returned HTTP ${response.status}.`); }
    const data = object(await response.json()).data;
    if (!Array.isArray(data)) throw new ModelError('local_unavailable', 'The local server returned an invalid model list.');
    return [...new Set(data.map(value => object(value).id).filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= localModelLimits.maxModelIdCharacters))];
  }
  async *chat(configuration: LocalModelConfiguration, request: { messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' }, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    const checked = validateLocalConfiguration(configuration);
    if (request.messages.some(message => message.local && (message.local.baseUrl !== checked.baseUrl || message.local.model !== checked.model))) {
      throw new ModelError('continuation_mismatch', 'Rebuild context before changing the local model or server.');
    }
    const messages = request.messages.map(({ local: _local, ...message }) => message);
    const events = chatCompletions(this.transport, { ...request, messages, model: checked.model }, signal, {
      url: `${checked.baseUrl}/chat/completions`, headers: { 'Content-Type': 'application/json' },
      parameters: { max_tokens: checked.maxOutputTokens, ...localGenerationParameters(checked.generationProfile) }, reasoningContent: true,
      connectionMessage: 'The local model server could not connect. Start it and check the port.',
      disconnectedMessage: 'The local model server disconnected before completion.',
      responseError: localResponseError,
      streamError: localStreamError,
    });
    for await (const event of events) {
      signal.throwIfAborted();
      // This is inference billing only. It excludes power and hardware costs.
      if (event.kind === 'usage') yield { ...event, usage: { ...event.usage, inputScope: 'request', cost: 0, accounting: 'observed', native: { ...event.usage.native, local: true } } };
      else {
        if (event.kind === 'result') {
          yield { kind: 'usage', usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed', native: { local: true } } };
          yield { ...event, continuation: { ...event.continuation, local: { baseUrl: checked.baseUrl, model: checked.model } } };
        } else yield event;
      }
    }
  }
}
