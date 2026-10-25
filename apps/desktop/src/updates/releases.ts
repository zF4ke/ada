import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, unlink, rmdir, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AdaUpdate } from '../../../../packages/protocol/src/updates.ts';
import { download, httpsDownloadResponse } from '../../../../packages/plugins/src/acquisition.ts';
import { compareVersions, validVersion } from '../../../../packages/plugins/src/semver.ts';
import { plainObject } from '../../../../packages/plugins/src/identity.ts';
import type { GitHubReleaseAccess } from './github.ts';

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

export async function checkAdaRelease(current: string, experimental: boolean, signal: AbortSignal, fetcher = fetch, github?: GitHubReleaseAccess) {
  let status: number | undefined;
  try {
    const bytes = await download(releaseApi, 2 * 1024 * 1024, signal, async (url, init) => {
      const response = await fetcher(url, { ...init, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Ada-updates' } });
      status = response.status; return response;
    });
    return availableAdaUpdate(JSON.parse(bytes.toString('utf8')), current, experimental);
  } catch (error) {
    if (signal.aborted || !github || ![401, 403, 404].includes(status ?? 0)) throw error;
    const update = availableAdaUpdate(await github.releases(signal), current, experimental);
    return update ? { ...update, access: 'github-cli' as const } : undefined;
  }
}

/** Only explicit download actions call this. Release checks never acquire executable bytes. */
export async function downloadAdaUpdate(update: AdaUpdate, directory: string, signal: AbortSignal, progress: (bytes: number) => void, fetcher = fetch, github?: GitHubReleaseAccess) {
  if (!validVersion(update.version) || update.filename !== `Ada-Setup-${update.version}.exe` || update.downloadUrl !== `${repository}/releases/download/${update.tag}/${update.filename}` || !/^sha256:[a-f0-9]{64}$/.test('sha256:' + update.sha256) || !Number.isSafeInteger(update.bytes) || update.bytes < 1 || update.bytes > maximumInstaller) throw new Error('Review a verified Ada release before downloading.');
  const root = resolve(directory); await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, 'incoming-')), target = join(folder, update.filename);
  let output: Awaited<ReturnType<typeof open>> | undefined;
  try {
    if (update.access === 'github-cli') {
      if (!github) throw new Error('The GitHub release connection is unavailable. Check for updates again.');
      await github.download(update, target, signal, progress);
      const retained = await lstat(target); if (!retained.isFile() || retained.isSymbolicLink()) throw new Error('The verified installer file changed. Download it again.');
      output = await open(target, 'r');
      const info = await output.stat(); if (!info.isFile() || info.size !== update.bytes) throw new Error('Installer verification failed. Download it again.');
      const hash = createHash('sha256'); let count = 0;
      for await (const chunk of output.createReadStream({ autoClose: false })) { signal.throwIfAborted(); count += chunk.length; if (count > update.bytes) throw new Error('The installer exceeded its verified size.'); hash.update(chunk); }
      if (count !== update.bytes || hash.digest('hex') !== update.sha256) throw new Error('Installer verification failed. Download it again.');
      await output.close(); output = undefined; signal.throwIfAborted(); progress(count); return target;
    }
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
