import { createHash } from 'node:crypto';
import { readAttachment, attachmentMediaType } from '../../../../packages/protocol/src/attachment-files.ts';
import type { Attachment } from '../../../../packages/protocol/src/attachments.ts';
import type { ChatMessage } from '../models/request.ts';

/** Only current-message images enter interpretation. File metadata stays available to tasks. */
export async function attachmentContext(attachments: Attachment[], supportsImages: boolean) {
  const messages: ChatMessage[] = [], files: Record<string, unknown>[] = [];
  let imageBytes = 0, textCharacters = 0;
  for (const attachment of attachments) {
    const file: Record<string, unknown> = { ...attachment };
    files.push(file);
    try {
      const bytes = await readAttachment(attachment.path);
      if (bytes.length !== attachment.bytes || createHash('sha256').update(bytes).digest('hex') !== attachment.hash) throw new Error('The attachment is missing or changed.');
      const mediaType = attachmentMediaType(bytes, attachment.name);
      if (mediaType.startsWith('image/')) {
        if (!supportsImages) { file.status = 'unsupported'; file.reason = 'The selected model cannot receive images.'; continue; }
        if (imageBytes + bytes.length > 20_000_000) { file.status = 'deferred'; file.reason = 'Combined images exceed the 20 MB message budget. Use image inspection for this file.'; continue; }
        imageBytes += bytes.length;
        messages.push({ role: 'user', content: [{ type: 'text', text: JSON.stringify({ attachment: attachment.name, id: attachment.id }) },
          { type: 'image_url', image_url: { url: `data:${mediaType};base64,${bytes.toString('base64')}`, detail: 'high' } }] });
        file.status = 'attached';
      } else if (mediaType === 'text/plain') {
        const text = bytes.toString('utf8'), excerpt = text.slice(0, Math.max(0, 32_000 - textCharacters));
        textCharacters += excerpt.length;
        file.status = 'text'; file.text = excerpt; file.truncated = excerpt.length < text.length;
      } else { file.status = 'file'; }
    } catch { file.status = 'unavailable'; file.reason = 'The attached file could not be read or failed verification.'; }
  }
  return { files, messages };
}
