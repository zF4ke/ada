import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChatMessage } from '../models/request.ts';
import { ModelError } from '../models/json.ts';
import type { CodexInput } from './session.ts';

/** Serialize a canonical bootstrap once and attach image bytes through native image inputs. */
export async function codexInput(messages: ChatMessage[], cwd: string, toolChoice?: 'required') {
  const images: CodexInput[] = [], temporary: string[] = [], transcript: Record<string, unknown>[] = [];
  const cleanup = () => Promise.all(temporary.map(path => unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; })));
  try {
    let imageIndex = 0;
    for (const [messageIndex, message] of messages.entries()) {
      const { role, content, tool_calls, tool_call_id, refusal } = message, parts = [];
      if (Array.isArray(content)) for (const part of content) {
        if (part.type === 'text') { parts.push(part); continue; }
        const image = part.image_url, label = `Ada image ${++imageIndex}, message ${messageIndex}`;
        images.push({ type: 'text', text: label });
        if (image.url.startsWith('data:')) {
          const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.url);
          if (!match) throw new ModelError('unsupported_input', 'The image data is invalid.');
          const bytes = Buffer.from(match[2]!, 'base64');
          if (bytes.length > 20_000_000) throw new ModelError('unsupported_input', 'Use an image up to 20 MB.');
          const path = join(cwd, `image-${randomUUID()}.${match[1]}`); temporary.push(path);
          await writeFile(path, bytes, { flag: 'wx' });
          images.push({ type: 'localImage', path, ...(image.detail ? { detail: image.detail } : {}) });
        } else images.push({ type: 'image', url: image.url, ...(image.detail ? { detail: image.detail } : {}) });
        parts.push({ type: 'image', attachment: label });
      }
      transcript.push({ role, content: Array.isArray(content) ? parts : content, ...(tool_calls ? { tool_calls } : {}), ...(tool_call_id ? { tool_call_id } : {}), ...(refusal ? { refusal } : {}) });
    }
    return { input: [{ type: 'text' as const, text: JSON.stringify({ ...(toolChoice ? { toolChoice } : {}), messages: transcript }) }, ...images], cleanup };
  } catch (error) { await cleanup(); throw error; }
}
