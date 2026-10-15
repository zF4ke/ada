import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { protect } from '../models/credentials.ts';
import type { MediaSettings, MediaSettingsInput, MediaState } from '../../../../packages/protocol/src/media.ts';
import { mediaAccess } from './access.ts';

const defaults: MediaSettings = { enabled: false, endpoint: 'https://api.openai.com/v1', imageModel: '', transcriptionModel: '', speechModel: '', voice: '' };
type Protection = typeof protect;
export function mediaEndpoint(value: unknown) {
  if (typeof value !== 'string' || value.length > 2000) throw new Error('Enter an API base URL.');
  let url: URL; try { url = new URL(value); } catch { throw new Error('Enter a valid API base URL.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('Use HTTPS, or HTTP on localhost, without URL credentials, query parameters or fragments.');
  return url.href.replace(/\/+$/, '');
}
function settings(value: unknown): MediaSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Enter media settings.');
  const item = value as Record<string, unknown>;
  if (typeof item.enabled !== 'boolean') throw new Error('Choose whether images and voice are enabled.');
  const fields = ['imageModel', 'transcriptionModel', 'speechModel', 'voice'] as const;
  for (const name of fields) if (typeof item[name] !== 'string' || item[name].length > 200 || /[\s\x00-\x1f]/.test(item[name])) throw new Error('Use explicit model IDs and a voice name without spaces.');
  return { enabled: item.enabled, endpoint: mediaEndpoint(item.endpoint), imageModel: item.imageModel as string,
    transcriptionModel: item.transcriptionModel as string, speechModel: item.speechModel as string, voice: item.voice as string };
}
async function writeAtomic(path: string, bytes: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const handle = await open(`${path}.next`, 'w', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  await rename(`${path}.next`, path);
}

/** One endpoint-bound credential shared by image and voice operations. */
export class MediaConfiguration {
  private saving: Promise<unknown> = Promise.resolve();
  constructor(private readonly directory: string, private readonly environment: NodeJS.ProcessEnv = process.env, private readonly protection: Protection = protect) {}
  use<T>(action: () => Promise<T>, signal?: AbortSignal) { return mediaAccess(this.directory, false, action, signal); }
  private async configured(): Promise<MediaSettings> {
    try { return settings(JSON.parse(await readFile(join(this.directory, 'media.json'), 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...defaults }; throw new Error('Images and voice settings could not be read. Save the configuration again.'); }
  }
  private async credential(endpoint: string): Promise<{ key: string; source: 'stored' | 'environment' | null }> {
    let encrypted: Buffer;
    try { encrypted = await readFile(join(this.directory, 'media.credentials.dpapi')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('The media credential could not be read. Save the API key again.');
      const key = this.environment.ADA_MEDIA_API_KEY ?? '';
      if (key && (key.length < 8 || key.length > 4096 || /\s/.test(key))) throw new Error('ADA_MEDIA_API_KEY is invalid. Set a key without spaces.');
      return { key, source: key ? 'environment' : null };
    }
    try {
      const stored = JSON.parse((await this.protection('unprotect', encrypted)).toString('utf8')) as { endpoint?: string; apiKey?: string };
      if (stored.endpoint !== endpoint || typeof stored.apiKey !== 'string' || !stored.apiKey) throw new Error();
      return { key: stored.apiKey, source: 'stored' };
    } catch { throw new Error('The saved media key cannot be opened for this endpoint. Save the API key again.'); }
  }
  async state(): Promise<MediaState> {
    let current = { ...defaults }, keyConfigured = false, credentialSource: MediaState['credentialSource'] = null, error: string | undefined;
    try { current = await this.configured(); const credential = await this.credential(current.endpoint); keyConfigured = Boolean(credential.key); credentialSource = credential.source; }
    catch (failure) { error = failure instanceof Error ? failure.message : 'Media configuration is unavailable.'; }
    const ready = current.enabled && keyConfigured && !error;
    const capabilities = { imageGeneration: ready && Boolean(current.imageModel), imageEditing: ready && Boolean(current.imageModel),
      transcription: ready && Boolean(current.transcriptionModel), speech: ready && Boolean(current.speechModel && current.voice) };
    return { settings: current, keyConfigured, credentialSource, capabilities, availability: Object.values(capabilities).some(Boolean) ? 'configured' : 'not-configured', qualification: 'not-live-tested', ...(error ? { error } : {}) };
  }
  save(input: MediaSettingsInput) {
    const saved = this.saving.then(() => mediaAccess(this.directory, true, async () => {
      const current = settings(input?.settings);
      if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length < 8 || input.apiKey.length > 4096 || /\s/.test(input.apiKey))) throw new Error('Enter a valid media API key.');
      let old: MediaSettings | undefined;
      try { old = await this.configured(); }
      catch (error) { if (input.apiKey === undefined) throw error; }
      if (old && old.endpoint !== current.endpoint && input.apiKey === undefined && (await this.credential(old.endpoint)).key) throw new Error('Enter the API key again when changing the media endpoint.');
      if (input.apiKey !== undefined) await writeAtomic(join(this.directory, 'media.credentials.dpapi'), await this.protection('protect', Buffer.from(JSON.stringify({ endpoint: current.endpoint, apiKey: input.apiKey }))));
      await writeAtomic(join(this.directory, 'media.json'), JSON.stringify(current));
      return this.state();
    }));
    this.saving = saved.catch(() => undefined); return saved;
  }
  async connection(capability: keyof MediaState['capabilities']) {
    const state = await this.state();
    if (!state.capabilities[capability]) throw new Error(state.error ?? `Configure ${capability} in Settings > Connections > Images and voice.`);
    return { settings: state.settings, key: (await this.credential(state.settings.endpoint)).key };
  }
}
