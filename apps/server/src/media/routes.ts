import type { MediaConfiguration } from './configuration.ts';
import type { MediaSettingsInput } from '../../../../packages/protocol/src/media.ts';

/** Mount inside the existing authenticated HTTP handler and write tracking. */
export async function mediaSettingsRoute(configuration: MediaConfiguration, method: string | undefined, url: URL, read: () => Promise<unknown>) {
  if (url.pathname !== '/v1/media') return null;
  if (method === 'GET') return { status: 200, body: await configuration.state() };
  if (method === 'PUT') {
    try { return { status: 200, body: await configuration.save(await read() as MediaSettingsInput) }; }
    catch (error) { return { status: 400, body: { error: error instanceof Error ? error.message : 'Media settings could not be saved.' } }; }
  }
  return { status: 405, body: { error: 'Use GET or PUT for media configuration.' } };
}
