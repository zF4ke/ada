import { createHash } from 'node:crypto';
import { loadImage } from '@napi-rs/canvas';
import { imageMediaType } from '../work/images.ts';
import type { WorkspaceFiles } from '../work/files.ts';
import type { McpResult } from './types.ts';

const imagePolicy = { maximumBytes: 20_000_000, maximumPixels: 16_000_000 } as const;
const extensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export type McpImageReference = { type: 'image_reference'; path: string; hash: string; bytes: number; mediaType: string };

/** Move binary content out of textual model context without changing its pixels or adjacent evidence. */
export async function stageMcpImages(files: WorkspaceFiles, attemptId: string, result: McpResult, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<McpResult> {
  signal.throwIfAborted();
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(attemptId)) throw new Error('MCP image publication requires an admitted attempt identity.');
  const content: unknown[] = [];
  for (const [index, value] of result.content.entries()) {
    signal.throwIfAborted();
    if (!value || typeof value !== 'object' || !('type' in value)) { content.push(value); continue; }
    const resource = value.type === 'resource' && 'resource' in value && value.resource && typeof value.resource === 'object' ? value.resource as Record<string, unknown> : undefined;
    const embedded = resource && typeof resource.mimeType === 'string' && resource.mimeType.startsWith('image/') && 'blob' in resource ? resource : undefined;
    if (value.type !== 'image' && !embedded) { content.push(value); continue; }
    const image = (embedded ? { data: embedded.blob, mimeType: embedded.mimeType } : value) as { data?: unknown; mimeType?: unknown; annotations?: unknown; _meta?: unknown };
    if (typeof image.mimeType !== 'string' || !extensions[image.mimeType] || typeof image.data !== 'string' || image.data.length > Math.ceil(imagePolicy.maximumBytes / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data)) throw new Error('MCP images require canonical PNG, JPEG, WebP or GIF base64 up to 20 MB.');
    const bytes = Buffer.from(image.data, 'base64');
    if (!bytes.length || bytes.length > imagePolicy.maximumBytes || imageMediaType(bytes) !== image.mimeType) throw new Error('MCP image bytes do not match their declared format.');
    try { const decoded = await loadImage(bytes); if (!decoded.width || !decoded.height || decoded.width * decoded.height > imagePolicy.maximumPixels) throw new Error(); }
    catch { throw new Error('MCP image could not be decoded within the supported pixel size.'); }
    signal.throwIfAborted();
    const hash = createHash('sha256').update(bytes).digest('hex');
    const path = `.ada-mcp/${attemptId}/image-${index + 1}.${extensions[image.mimeType]}`;
    const reference = await files.createStream(path, (async function* () { yield bytes; })(), signal, { hash, bytes: bytes.length }, authorize);
    content.push({ type: 'image_reference', ...reference, mediaType: image.mimeType, ...(embedded && typeof embedded.uri === 'string' ? { sourceUri: embedded.uri } : {}),
      ...(image.annotations !== undefined ? { annotations: image.annotations } : {}), ...(image._meta !== undefined ? { _meta: image._meta } : {}) } satisfies McpImageReference & { annotations?: unknown; _meta?: unknown; sourceUri?: string });
  }
  return { ...result, content };
}
