import { basename } from 'node:path';
import { lstat } from 'node:fs/promises';
import type { MediaState } from '../../../../packages/protocol/src/media.ts';
import { WorkspaceFiles, type FileReference } from '../work/files.ts';
import { MediaConfiguration } from './configuration.ts';
import { MediaError, jsonResponse, mediaPolicy, mediaRequest, mediaUsage, redactMediaSecret, type Progress } from './http.ts';
import { completeWav, pngMetadata, uploadType, wavMetadata } from './formats.ts';
import { loadImage } from '@napi-rs/canvas';

type Control = { signal: AbortSignal; authorize: () => Promise<boolean>; progress?: Progress };
const capability: Record<string, keyof MediaState['capabilities']> = { image_generate: 'imageGeneration', image_edit: 'imageEditing', transcribe_audio: 'transcription', synthesize_speech: 'speech' };
const requiredText = (value: unknown, label: string, maximum: number) => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`Supply ${label} of 1 to ${maximum} characters.`);
  return value;
};

/** A selected media account supplies bytes. Ada retains authority and file publication. */
export class MediaService {
  constructor(readonly configuration: MediaConfiguration, private readonly fetcher = fetch) {}
  capabilities() { return this.configuration.state(); }
  async resources(files: WorkspaceFiles, name: string, args: Record<string, unknown>) {
    if (name === 'media_capabilities') return [{ key: 'media/configuration', mode: 'read' as const }];
    const inputs = name === 'image_edit' ? args.images : name === 'transcribe_audio' ? [args.file] : [];
    if (!Array.isArray(inputs)) throw new Error('Supply verified media file references.');
    return [{ key: 'media/configuration', mode: 'read' as const }, await files.resource(requiredText(args.output, 'an output path', 2000), 'write'),
      ...await Promise.all(inputs.map(input => files.resource((input as FileReference)?.path, 'read')))];
  }
  async execute(files: WorkspaceFiles, name: string, args: Record<string, unknown>, control: Control) {
    return this.configuration.use(() => this.executeSelected(files, name, args, control), control.signal);
  }
  private async executeSelected(files: WorkspaceFiles, name: string, args: Record<string, unknown>, control: Control) {
    if (name === 'media_capabilities') return { outcome: 'succeeded' as const, released: true, value: await this.capabilities() };
    const selected = capability[name]; if (!selected) throw new Error('Unknown media tool.');
    const progress = control.progress ?? (() => {}), signal = control.signal;
    let dispatched = false, secret = '';
    try {
      signal.throwIfAborted();
      const connection = await this.configuration.connection(selected), settings = connection.settings;
      secret = connection.key;
      const output = requiredText(args.output, 'an output path', 2000);
      const extension = name === 'synthesize_speech' ? '.wav' : name === 'transcribe_audio' ? '.txt' : '.png';
      if (!output.toLowerCase().endsWith(extension)) throw new Error(`Use an output filename ending in ${extension}.`);
      const destination = await files.path(output);
      const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
      if (existing) throw new Error('The output path already exists. Choose a new filename before contacting the media provider.');
      let totalUpload = 0;
      const upload = async (reference: unknown, image: boolean) => {
        if (!reference || typeof reference !== 'object') throw new Error('Use a verified workspace file reference.');
        const item = reference as FileReference;
        if (!Number.isSafeInteger(item.bytes) || item.bytes < 1 || item.bytes > mediaPolicy.uploadBytes) throw new Error('Use an input file up to 20 MB.');
        const bytes = await files.verifiedBytes(item.path, item.hash, signal);
        if (bytes.length !== item.bytes) throw new Error('The input file changed. Inspect it again.');
        totalUpload += bytes.length; if (totalUpload > mediaPolicy.uploadBytes) throw new Error('Use at most 20 MB of input files per media request.');
        const type = uploadType(item.path, bytes, image);
        if (image) {
          try { const decoded = await loadImage(bytes); if (!decoded.width || !decoded.height || decoded.width * decoded.height > mediaPolicy.maximumImagePixels) throw new Error(); }
          catch { throw new Error('The input image could not be decoded within the supported dimensions.'); }
        }
        return new File([new Uint8Array(bytes)], basename(item.path), { type });
      };
      let path: string, body: string | FormData, model: string, maximum: number;
      if (name === 'image_generate' || name === 'image_edit') {
        const prompt = requiredText(args.prompt, 'an image prompt', 32_000), options: Record<string, string | number> = { model: settings.imageModel, prompt, n: 1, output_format: 'png' };
        if (args.size !== undefined) {
          if (!['auto', '1024x1024', '1536x1024', '1024x1536'].includes(String(args.size))) throw new Error('Choose an offered image size.');
          options.size = String(args.size);
        }
        if (args.background !== undefined) {
          if (!['auto', 'transparent', 'opaque'].includes(String(args.background))) throw new Error('Choose auto, transparent or opaque background.');
          options.background = String(args.background);
        }
        if (name === 'image_edit') {
          if (!Array.isArray(args.images) || args.images.length < 1 || args.images.length > mediaPolicy.maximumImages) throw new Error('Supply one to four verified images.');
          const multipart = new FormData(); for (const [key, value] of Object.entries(options)) multipart.set(key, String(value));
          for (const image of args.images) multipart.append('image[]', await upload(image, true));
          body = multipart; path = 'images/edits';
        } else { body = JSON.stringify(options); path = 'images/generations'; }
        model = settings.imageModel; maximum = mediaPolicy.imageResponseBytes;
      } else if (name === 'transcribe_audio') {
        const multipart = new FormData(); multipart.set('model', settings.transcriptionModel); multipart.set('response_format', 'json'); multipart.set('file', await upload(args.file, false));
        body = multipart; path = 'audio/transcriptions'; model = settings.transcriptionModel; maximum = mediaPolicy.transcriptResponseBytes;
      } else {
        body = JSON.stringify({ model: settings.speechModel, input: requiredText(args.text, 'speech text', 4096), voice: settings.voice, response_format: 'wav' });
        path = 'audio/speech'; model = settings.speechModel; maximum = mediaPolicy.audioResponseBytes;
      }
      if (!await control.authorize()) throw new MediaError('cancelled', 'Stopped before contacting the media provider.');
      signal.throwIfAborted(); dispatched = true;
      const response = await mediaRequest(this.fetcher, settings.endpoint, connection.key, path, body, maximum, signal, progress, name);
      progress({ phase: 'verifying', operation: name });
      let bytes: Buffer, mediaType: string, metadata: Record<string, unknown> = {}, usage: unknown = null;
      if (name === 'synthesize_speech') {
        if (!['audio/wav', 'audio/x-wav', 'audio/wave'].includes(response.contentType)) throw new MediaError('invalid_response', 'The speech provider did not return WAV audio.', true);
        bytes = completeWav(response.bytes); mediaType = 'audio/wav'; metadata = { ...wavMetadata(bytes), synthetic: true };
      } else {
        const value = jsonResponse(response.bytes, response.contentType); usage = mediaUsage(value.usage);
        if (name === 'transcribe_audio') {
          if (typeof value.text !== 'string' || value.text.length > mediaPolicy.transcriptResponseBytes) throw new MediaError('invalid_response', 'The provider returned no readable transcription text.', true);
          bytes = Buffer.from(value.text, 'utf8'); mediaType = 'text/plain'; metadata = { text: value.text };
        } else {
          const data = value.data;
          if (!Array.isArray(data) || data.length !== 1 || typeof data[0]?.b64_json !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data[0].b64_json)) throw new MediaError('invalid_response', 'The image provider returned no single base64 PNG. URL-only image responses are unsupported.', true);
          bytes = Buffer.from(data[0].b64_json, 'base64');
          if (bytes.toString('base64') !== data[0].b64_json) throw new MediaError('invalid_response', 'The image response has invalid base64 data.', true);
          mediaType = 'image/png'; metadata = pngMetadata(bytes);
          try { await loadImage(bytes); }
          catch { throw new MediaError('invalid_response', 'The provider PNG could not be decoded. No image was published.', true); }
        }
      }
      if (bytes.length > mediaPolicy.uploadBytes) throw new MediaError('response_too_large', 'The generated file exceeds the 20 MB workspace media limit.', true);
      const chunks = async function* () { yield bytes; };
      const reference = await files.createStream(output, chunks(), signal, undefined, control.authorize);
      progress({ phase: 'saved', operation: name, bytes: reference.bytes });
      return { outcome: 'succeeded' as const, released: true, value: { files: [reference], mediaType, ...metadata, model,
        endpoint: settings.endpoint, requestId: response.requestId, usage, cost: null, goalVerified: false } };
    } catch (error) {
      if (!dispatched && !signal.aborted && !(error instanceof MediaError)) throw error;
      const detail = error instanceof Error ? redactMediaSecret(error.message, secret) : 'The result could not be published.';
      const failure = error instanceof MediaError ? error : new MediaError(signal.aborted ? 'cancelled' : 'publication', signal.aborted ? 'Media operation stopped before publication.' : `The media result could not be published: ${detail}`, dispatched);
      return { outcome: failure.code === 'cancelled' ? 'cancelled' as const : 'failed' as const, released: true,
        value: { error: failure.message, code: failure.code, ...(failure.status ? { status: failure.status } : {}), effectMayHaveOccurred: failure.effectMayHaveOccurred, providerMayHaveProcessed: failure.effectMayHaveOccurred } };
    }
  }
}
