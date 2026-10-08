import { localChoice, type LocalModelConfiguration, type LocalModelDiscovery, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { localGenerationProfiles, localGenerationParameters, type LocalGenerationProfile } from '../../../../packages/protocol/src/local-generation.ts';
import { localModelLimits } from '../../../../packages/protocol/src/local-model-settings.ts';
import { LocalDiscovery, normalizeLocalEndpoint } from './local-discovery.ts';
import { readLmStudioLoadingPolicy, type LocalLoadingPolicy } from './local-loading-policy.ts';
import { ModelError, object } from './json.ts';
import { chatCompletions } from './chat-completions.ts';
import { localResponseError, localStreamError } from './local-error.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import type { ModelStreamEvent } from './stream.ts';
import type { ModelGeneration } from './generation-policy.ts';


export function validateLocalConfiguration(raw: unknown): LocalModelConfiguration {
  const value = object(raw);
  const baseUrl = normalizeLocalEndpoint(value.baseUrl);
  if (typeof value.model !== 'string' || !value.model.trim() || value.model.length > localModelLimits.maxModelIdCharacters || /[\x00-\x1f\x7f]/.test(value.model) ||
      !Number.isSafeInteger(value.contextLength) || Number(value.contextLength) < localModelLimits.minContext || Number(value.contextLength) > localModelLimits.maxContext ||
      !Number.isSafeInteger(value.maxOutputTokens) || Number(value.maxOutputTokens) < localModelLimits.minOutput || Number(value.maxOutputTokens) >= Number(value.contextLength) || typeof value.images !== 'boolean') {
    throw new ModelError('invalid_configuration', 'Choose a model ID and valid context and output token limits.');
  }
  if (value.generationProfile !== undefined && !localGenerationProfiles.some(profile => profile.id === value.generationProfile)) {
    throw new ModelError('invalid_configuration', 'Choose an available local generation profile.');
  }
  return { baseUrl, model: value.model.trim(), contextLength: Number(value.contextLength), maxOutputTokens: Number(value.maxOutputTokens), images: value.images,
    ...(value.generationProfile !== undefined ? { generationProfile: value.generationProfile as LocalGenerationProfile } : {}) };
}

export function localMetadata(configuration?: LocalModelConfiguration): ModelMetadata {
  return { id: localChoice.id, name: configuration?.model ?? localChoice.name, observedAt: '', intelligence: null,
    modalities: configuration?.images ? ['text', 'image'] : ['text'], endpoints: configuration ? [{ provider: 'local', name: 'Local server',
      price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: ['tools'], contextLength: configuration.contextLength }] : [] };
}

/** Direct inference only. Ada validates and executes the returned proposals. */
export class LocalModels {
  private readonly discovery: LocalDiscovery;
  constructor(private readonly transport: typeof fetch = fetch, private readonly loadingPolicy: LocalLoadingPolicy = readLmStudioLoadingPolicy) { this.discovery = new LocalDiscovery(transport); }
  async discover(baseUrl: string, signal?: AbortSignal): Promise<string[]> {
    return (await this.inspect(baseUrl, signal)).models;
  }
  inspect(baseUrl: string, signal?: AbortSignal): Promise<LocalModelDiscovery> { return this.discovery.inspect(baseUrl, signal); }
  contextLength(baseUrl: string, model: string, signal?: AbortSignal) { return this.discovery.contextLength(baseUrl, model, signal); }
  async *chat(configuration: LocalModelConfiguration, request: { messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required'; generation?: ModelGeneration }, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    const checked = validateLocalConfiguration(configuration);
    if (request.messages.some(message => message.local && (message.local.baseUrl !== checked.baseUrl || message.local.model !== checked.model))) {
      throw new ModelError('continuation_mismatch', 'Rebuild context before changing the local model or server.');
    }
    const messages = request.messages.map(({ local: _local, ...message }) => message);
    const instance = await this.discovery.requireLoaded(checked.baseUrl, checked.model, signal);
    if (!await this.loadingPolicy(checked.baseUrl, signal)) throw new ModelError('local_loading_forbidden', 'Turn off JIT model loading in LM Studio and manually load the selected model. Ada will not load models automatically.');
    signal.throwIfAborted();
    const events = chatCompletions(this.transport, { ...request, messages, model: instance }, signal, {
      url: `${checked.baseUrl}/chat/completions`, headers: { 'Content-Type': 'application/json' },
      parameters: { max_tokens: Math.min(checked.maxOutputTokens, request.generation?.maxOutputTokens ?? Infinity), ...localGenerationParameters(checked.generationProfile) }, reasoningContent: true,
      connectionMessage: 'The local model server could not connect. Start it and check the port.',
      disconnectedMessage: 'The local model server disconnected before completion.',
      responseError: localResponseError,
      streamError: localStreamError,
    });
    try { for await (const event of events) {
      signal.throwIfAborted();
      // This is inference billing only. It excludes power and hardware costs.
      if (event.kind === 'usage') yield { ...event, usage: { ...event.usage, inputScope: 'request', cost: 0, accounting: 'observed', native: { ...event.usage.native, local: true } } };
      else {
        if (event.kind === 'result') {
          yield { kind: 'usage', usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed', native: { local: true } } };
          yield { ...event, continuation: { ...event.continuation, local: { baseUrl: checked.baseUrl, model: checked.model } } };
        } else yield event;
      }
    } } catch (error) {
      if (error instanceof ModelError && error.code === 'input_limit') this.discovery.invalidate(checked.baseUrl);
      throw error;
    }
  }
}
