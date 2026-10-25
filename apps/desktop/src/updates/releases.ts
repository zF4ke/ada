import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, unlink, rmdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AdaUpdate } from '../../../../packages/protocol/src/updates.ts';
import { download, httpsDownloadResponse } from '../../../../packages/plugins/src/acquisition.ts';
import { compareVersions, validVersion } from '../../../../packages/plugins/src/semver.ts';
import { plainObject } from '../../../../packages/plugins/src/identity.ts';

const repository = 'https://github.com/zF4ke/ada';
export const releaseApi = 'https://api.github.com/repos/zF4ke/ada/releases?per_page=30';
const maximumInstaller = 512 * 1024 * 1024;

export function availableAdaUpdate(value: unknown, current: string, experimental: boolean): AdaUpdate | undefined {
  if (!Array.isArray(value) || value.length > 30 || !validVersion(current)) throw new Error('Ada release information is invalid.');
  const updates: AdaUpdate[] = [];
  for (const item of value) {
    if (!plainObject(item) || item.draft !== false || typeof item.prerelease !== 'boolean' || typeof item.tag_name !== 'string' || !Array.isArray(item.assets) || item.assets.length > 100) continue;
    const version = item.tag_name.replace(/^v/, '');
    if (!validVersion(version) || compareVersions(version, current) <= 0 || !experimental && (item.prerelease || version.includes('-'))) continue;
    const filename = `Ada-Setup-${version}.exe`, url = `${repository}/releases/tag/${item.tag_name}`;
    if (item.html_url !== url) continue;
    const asset = item.assets.find(asset => plainObject(asset) && asset.name === filename);
    if (!plainObject(asset) || asset.browser_download_url !== `${repository}/releases/download/${item.tag_name}/${filename}` || typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || !Number.isSafeInteger(asset.size) || Number(asset.size) < 1 || Number(asset.size) > maximumInstaller) continue;
    updates.push({ version, tag: item.tag_name, notes: typeof item.body === 'string' ? item.body.slice(0, 16000) : '', url, filename, downloadUrl: asset.browser_download_url, bytes: Number(asset.size), sha256: asset.digest.slice(7), experimental: item.prerelease });
  }
  return updates.sort((a, b) => compareVersions(b.version, a.version))[0];
}

export async function checkAdaRelease(current: string, experimental: boolean, signal: AbortSignal, fetcher = fetch) {
  const bytes = await download(releaseApi, 2 * 1024 * 1024, signal, fetcher);
  return availableAdaUpdate(JSON.parse(bytes.toString('utf8')), current, experimental);
}

/** Only explicit download actions call this. Release checks never acquire executable bytes. */
export async function downloadAdaUpdate(update: AdaUpdate, directory: string, signal: AbortSignal, progress: (bytes: number) => void, fetcher = fetch) {
  if (!validVersion(update.version) || update.filename !== `Ada-Setup-${update.version}.exe` || update.downloadUrl !== `${repository}/releases/download/${update.tag}/${update.filename}` || !/^sha256:[a-f0-9]{64}$/.test('sha256:' + update.sha256) || !Number.isSafeInteger(update.bytes) || update.bytes < 1 || update.bytes > maximumInstaller) throw new Error('Review a verified Ada release before downloading.');
  const root = resolve(directory); await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, 'incoming-')), target = join(folder, update.filename);
  let output: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const response = await httpsDownloadResponse(update.downloadUrl, signal, fetcher);
    output = await open(target, 'wx');
    const hash = createHash('sha256'); let count = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted(); count += chunk.length;
      if (count > update.bytes) throw new Error('The installer exceeded its verified size.');
      hash.update(chunk); await output.writeFile(chunk); progress(count);
    }
    signal.throwIfAborted();
    if (count !== update.bytes || hash.digest('hex') !== update.sha256) throw new Error('Installer verification failed. Download it again.');
    await output.sync(); await output.close(); output = undefined;
    return target;
  } catch (error) {
    await output?.close(); await unlink(target).catch(() => undefined); await rmdir(folder).catch(() => undefined); throw error;
  }
}
