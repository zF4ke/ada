export const maxAttachments = 20;
export const maxAttachmentBytes = 20_000_000;
export type Attachment = { id: string; name: string; path: string; bytes: number; hash: string; mediaType: string };
export type AttachmentInput = { name: string; path?: string; data?: Uint8Array };

export function parseAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value) || value.length > maxAttachments) throw new Error('Attach up to 20 files per message.');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^[a-f0-9-]{36}$/.test(item.id) || ids.has(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 255 ||
        typeof item.path !== 'string' || !item.path || item.path.length > 32768 ||
        !Number.isSafeInteger(item.bytes) || item.bytes < 0 || item.bytes > maxAttachmentBytes ||
        typeof item.hash !== 'string' || !/^[a-f0-9]{64}$/.test(item.hash) ||
        typeof item.mediaType !== 'string' || item.mediaType.length > 100) throw new Error('Invalid attachment.');
    ids.add(item.id);
    return { id: item.id, name: item.name, path: item.path, bytes: item.bytes, hash: item.hash, mediaType: item.mediaType };
  });
}
