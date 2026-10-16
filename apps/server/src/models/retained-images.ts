import type { ChatMessage, ContentPart } from './request.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { ModelError } from './json.ts';
import { imageMediaType } from '../knowledge/image-format.ts';

/** Retained references keep encoded pixels out of task journals and operation requests. */
export async function resolveRetainedImages(messages: ChatMessage[], persistence: Persistence, directory: string, signal: AbortSignal): Promise<ChatMessage[]> {
  const assets = new KnowledgeAssets(directory, persistence), loaded = new Map<string, ContentPart>();
  const result: ChatMessage[] = [];
  for (const message of messages) {
    if (!message.images?.length) { result.push(message); continue; }
    const { images, ...plain } = message;
    const content: ContentPart[] = typeof plain.content === 'string' ? [{ type: 'text', text: plain.content }] : [...plain.content ?? []];
    for (const image of images) {
      signal.throwIfAborted(); const identity = `${image.recordId}/${image.revisionId}`;
      let part = loaded.get(identity);
      if (!part) {
        const record = await persistence.knowledge('inspect', image.recordId, image.revisionId);
        if (record?.content.kind !== 'asset' || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(record.content.mediaType) || record.content.bytes > 20_000_000) throw new ModelError('invalid_request', 'The retained screen image is unavailable. Capture the screen again.');
        const bytes = await assets.read(record.content.hash, record.content.bytes);
        if (imageMediaType(bytes) !== record.content.mediaType) throw new ModelError('invalid_request', 'The retained image bytes do not match their format. Capture the screen again.');
        part = { type: 'image_url', image_url: { url: `data:${record.content.mediaType};base64,${bytes.toString('base64')}`, detail: 'high' } };
        loaded.set(identity, part);
      }
      content.push(part);
    }
    result.push({ ...plain, content });
  }
  signal.throwIfAborted(); return result;
}
