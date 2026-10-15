import instructions from '../../../../resources/prompts/image-inspection.md';
import writing from '../../../../resources/prompts/writing.md';
import type { ModelService } from '../models/service.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import type { ToolSchema } from '../models/request.ts';
import type { ToolExecution } from './tools.ts';

export const imageTool: ToolSchema = { type: 'function', function: { name: 'inspect_image',
  description: 'Inspect an exact retained image revision. Omit model to use this task model. Prefer that route when it supports images; a routine screenshot check does not need a stronger model. Choose another enabled availableVisionModels route only for a concrete capability or quality need, considering its charging and price evidence. Its call is charged to the normal cost ledger. The result is an observation, not live state or proof of an action. Call alone.',
  parameters: { type: 'object', additionalProperties: false, properties: {
    recordId: { type: 'string', minLength: 1 }, revisionId: { type: 'string', minLength: 1 }, model: { type: 'string', minLength: 1 }, question: { type: 'string', minLength: 1, maxLength: 32_000 },
  }, required: ['recordId', 'revisionId', 'question'] } } };

export function imageMediaType(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return undefined;
}

export function imageResult(attempt: ModelAttempt): ToolExecution {
  return { outcome: attempt.status === 'complete' ? 'succeeded' : attempt.status === 'interrupted' ? 'cancelled' : 'failed', released: true,
    value: { modelAttemptId: attempt.id, model: attempt.model, status: attempt.status, text: attempt.text, usage: attempt.usage,
      ...(attempt.error ? { error: attempt.error } : {}), goalVerified: false } };
}

export class ImageInspector {
  constructor(private readonly persistence: Persistence, private readonly directory: string,
    private readonly models: Pick<ModelService, 'invoke' | 'attempt'> & Partial<Pick<ModelService, 'state' | 'releaseSession'>>) {}
  available(parentModel?: string) {
    const state = this.models.state?.();
    const freeOnly = parentModel !== undefined && state?.configuration.routes.find(route => route.model === parentModel)?.charging !== 'paid';
    return state?.configuration.routes.flatMap(route => {
      const metadata = state.catalog.find(model => model.id === route.model);
      return metadata && !metadata.error && metadata.modalities.includes('image') && (!freeOnly || route.charging !== 'paid') ? [{ model: route.model, name: metadata.name, charging: route.charging,
        ...(parentModel ? { preferred: route.model === parentModel, prices: metadata.endpoints.map(endpoint => ({ provider: endpoint.provider, price: endpoint.price })) } : {}) }] : [];
    }) ?? [];
  }
  async inspect(taskId: string, attemptId: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, parentModel = args.model as string): Promise<ToolExecution> {
    const model = typeof args.model === 'string' ? args.model : parentModel;
    const record = await this.persistence.knowledge('inspect', args.recordId as string, args.revisionId as string);
    if (record?.content.kind !== 'asset') throw new Error('That image revision is unavailable.');
    const prior = await this.models.attempt(attemptId);
    if (prior && prior.status !== 'running') return imageResult(prior);
    if (!this.available(parentModel).some(route => route.model === model)) throw new Error('Choose an enabled image-capable model from availableVisionModels. A free task cannot switch to paid image inference. No fallback was used.');
    const asset = record.content;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(asset.mediaType) || asset.bytes > 20_000_000) throw new Error('Use a PNG, JPEG, WebP, or GIF image up to 20 MB.');
    const bytes = await new KnowledgeAssets(this.directory, this.persistence).read(asset.hash, asset.bytes);
    if (imageMediaType(bytes) !== asset.mediaType) throw new Error('The image bytes do not match their declared format.');
    signal.throwIfAborted();
    if (!await this.persistence.knowledge('inspect', record.recordId, record.revisionId)) throw new Error('The image evidence is no longer available.');
    if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before image inference.' } };
    const sessionId = `image-inspection-${taskId}-${attemptId}`;
    try {
      let result = await this.models.invoke({ id: attemptId, model, sessionId, messages: [
        { role: 'system', content: `${instructions}\n${writing}` },
        { role: 'user', content: [{ type: 'text', text: JSON.stringify({ question: args.question, image: { recordId: record.recordId, revisionId: record.revisionId, name: asset.name, purpose: asset.purpose, recordedAt: record.recordedAt } }) },
          { type: 'image_url', image_url: { url: `data:${asset.mediaType};base64,${bytes.toString('base64')}`, detail: 'high' } }] },
      ] }, signal);
      while (result.status === 'running') {
        await new Promise(resolve => setTimeout(resolve, 30)); result = await this.models.attempt(attemptId) ?? result;
      }
      return imageResult(result);
    } finally { await this.models.releaseSession?.(sessionId); }
  }
}
