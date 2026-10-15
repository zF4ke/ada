import type { ToolSchema } from '../models/request.ts';
import { mediaPolicy } from './http.ts';

const reference = { type: 'object', additionalProperties: false, required: ['path', 'hash', 'bytes'], properties: {
  path: { type: 'string', minLength: 1 }, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, bytes: { type: 'integer', minimum: 1, maximum: mediaPolicy.uploadBytes },
} };
const output = { type: 'string', minLength: 1, maxLength: 2000 };
const prompt = { type: 'string', minLength: 1, maxLength: 32_000 };
const imageOptions = { size: { enum: ['auto', '1024x1024', '1536x1024', '1024x1536'] }, background: { enum: ['auto', 'transparent', 'opaque'] } };
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolSchema => ({ type: 'function', function: {
  name, description, parameters: { type: 'object', additionalProperties: false, properties, required },
} });
export const mediaTools = [
  tool('media_capabilities', 'Inspect configured image and voice models, endpoint and credential availability without exposing secrets, contacting a model or starting a local server. Configured does not mean live-qualified. Uses an explicit media API account, separate from the chat route.', {}, []),
  tool('image_generate', 'Generate one PNG using the configured media API account. This may incur provider charges. Requires an owner request for image creation. Saves a verified workspace file; inspect the actual image before claiming its visual goal is met. No silent fallback or retry. Call alone.', { prompt, output, ...imageOptions }, ['prompt', 'output']),
  tool('image_edit', 'Edit one to four verified PNG/JPEG/WebP workspace images with the configured media API account, at most 20 MB combined. Sends the selected bytes as multipart images and saves a new PNG. This may incur provider charges. Preserve the requested reference details and inspect the result. Call alone.', { prompt, images: { type: 'array', minItems: 1, maxItems: mediaPolicy.maximumImages, items: reference }, output, ...imageOptions }, ['prompt', 'images', 'output']),
  tool('transcribe_audio', 'Transcribe one verified workspace audio file up to 20 MB using the configured media API account. Sends the selected audio, preserving a transcript text file. Supports WAV, MP3, M4A, MP4, FLAC, OGG and WebM. Does not record a microphone. May incur provider charges. Call alone.', { file: reference, output }, ['file', 'output']),
  tool('synthesize_speech', 'Create AI-generated speech as a verified WAV workspace file using the configured media model and voice. Uses this API account and may incur charges. Does not autoplay, record audio or change microphone devices. Tell the listener it is generated speech. Call alone.', { text: { type: 'string', minLength: 1, maxLength: 4096 }, output }, ['text', 'output']),
];
export const mediaToolNames = new Set(mediaTools.map(item => item.function.name));
