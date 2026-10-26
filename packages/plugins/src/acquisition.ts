import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { PluginCatalog, PluginInstallSource, PluginInstalled, PluginManifest, PluginOrigin, PluginProgress, PluginRef } from '../../protocol/src/plugins.ts';
import { canonical, digest, isBase64, keys, packagePath, plainObject, pluginId, samePlugin, validDigest } from './identity.ts';
import { validVersion } from './semver.ts';
import { atomicJson, boundedFile, optionalJson, regularFiles, withFileLock } from './files.ts';
import { pluginLimits, validateManifest } from './manifest.ts';
import { decodeArchive, encodeArchive } from './archive.ts';

export type GitRunner = (cwd: string, arguments_: string[], signal: AbortSignal) => Promise<Buffer>;
export type AcquisitionOptions = { git?: GitRunner; fetch?: typeof fetch; progress?: (progress: PluginProgress) => void; namespace?: 'plugins' | 'desktop-plugins' };
export async function httpsDownloadResponse(urlText: string, signal: AbortSignal, fetcher = fetch) {
  let url = new URL(urlText), response: Response | undefined; const visited = new Set<string>();
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Package downloads require an HTTPS URL without credentials.');
    if (visited.has(url.href)) throw new Error('Plugin download redirect loop.'); visited.add(url.href);
    response = await fetcher(url, { signal, redirect: 'manual', credentials: 'omit' });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location'); await response.body?.cancel(); if (!location || redirects === 5) throw new Error('Plugin download exceeded its redirect limit.'); url = new URL(location, url); response = undefined;
  }
  if (!response) throw new Error('Plugin download did not resolve an artifact.');
  if (!response.ok || !response.body) throw new Error('Plugin download failed.');
  return response;
}
export async function download(urlText: string, maximum: number, signal: AbortSignal, fetcher = fetch, progress?: (bytes: number, total?: number) => void) {
  const response = await httpsDownloadResponse(urlText, signal, fetcher);
  const declared = response.headers.get('content-length'), encoding = response.headers.get('content-encoding');
  // Fetch decodes compressed bodies while retaining the compressed wire length.
  const total = (!encoding || encoding.toLowerCase() === 'identity') && declared && /^\d+$/.test(declared) ? Number(declared) : undefined;
  if (total !== undefined && total > maximum) { await response.body?.cancel(); throw new Error('Plugin download exceeds its byte limit.'); }
  let count = 0; const parts: Buffer[] = [];
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) { signal.throwIfAborted(); count += chunk.length; if (count > maximum) throw new Error('Plugin download exceeds its byte limit.'); parts.push(Buffer.from(chunk)); progress?.(count, total); }
  if (total !== undefined && count !== total) throw new Error('Plugin download was truncated.'); return Buffer.concat(parts);
}
export class PluginPackages {
  readonly root: string;
  private readonly listeners = new Set<(value: PluginProgress) => void>();
  readonly errors: { digest: string; error: string }[] = [];
  private readonly verification = new Map<string, { verifiedAt?: string; error?: string }>();
  constructor(directory: string, private readonly options: AcquisitionOptions = {}) { this.root = resolve(directory, options.namespace ?? 'plugins', 'packages'); }
  subscribeProgress(listener: (value: PluginProgress) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private progress(value: PluginProgress) { this.options.progress?.(value); for (const listener of this.listeners) listener(value); }
  private path(reference: PluginRef) { if (!validDigest(reference.digest)) throw new Error('Invalid package digest.'); return join(this.root, reference.digest); }
  async inspect(reference: PluginRef): Promise<PluginInstalled> {
    try { const installed = await this.inspectBytes(reference), verifiedAt = new Date().toISOString(); this.verification.set(reference.digest, { verifiedAt }); return { ...installed, verifiedAt }; }
    catch (error) { this.verification.set(reference.digest, { ...this.verification.get(reference.digest), error: 'Package files failed integrity checks. Disable or reinstall this version before use.' }); throw error; }
  }
  private async inspectBytes(reference: PluginRef): Promise<PluginInstalled> {
    const path = this.path(reference), root = await lstat(path); if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Stored package directories cannot be links.');
    const receipt = await optionalJson<PluginInstalled['receipt']>(join(path, 'receipt.json'));
    const { manifest, files } = await this.inspectFolder(join(path, 'package'));
    const actual = { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) };
    if (!samePlugin(actual, reference) || !receipt || receipt.format !== 1 || !samePlugin(receipt.package, reference) || receipt.manifestDigest !== reference.digest || files.size !== manifest.files.length) throw new Error('Stored plugin identity failed verification.');
    return { reference: actual, manifest, receipt, path: join(path, 'package'), integrity: 'verified' };
  }
  /** Browsing verifies only the bounded manifest identity. It never attests that cached executable bytes are still unchanged. */
  async metadata(reference: PluginRef): Promise<PluginInstalled> {
    const path = this.path(reference), stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid retained plugin folder.');
    const receipt = await optionalJson<PluginInstalled['receipt']>(join(path, 'receipt.json'));
    const manifest = validateManifest(JSON.parse((await boundedFile(join(path, 'package', 'ada-plugin.json'), pluginLimits.manifestBytes)).toString()));
    if (!receipt || !samePlugin(receipt.package, reference) || digest(canonical(manifest)) !== reference.digest || manifest.id !== reference.id || manifest.version !== reference.version) throw new Error('Plugin metadata identity failed verification.');
    const evidence = this.verification.get(reference.digest);
    return { reference, receipt, manifest, path: join(path, 'package'), integrity: evidence?.error ? 'invalid' : 'unverified', ...evidence };
  }
  async list(includeRetained = false): Promise<PluginInstalled[]> {
    const { readdir } = await import('node:fs/promises'); const result: PluginInstalled[] = []; this.errors.length = 0;
    for (const name of (await readdir(this.root).catch(error => { if (error.code === 'ENOENT') return []; throw error; })).filter(validDigest).sort()) {
      try {
        const receipt = await optionalJson<PluginInstalled['receipt']>(join(this.root, name, 'receipt.json')); if (!receipt || receipt.removedAt && !includeRetained) continue;
        if (receipt.package?.digest !== name) throw new Error('Package receipt is stored under another identity.');
        result.push(await this.metadata(receipt.package));
      } catch { this.errors.push({ digest: name, error: 'Package metadata could not be verified. Retained inputs were preserved.' }); }
    }
    return result;
  }
  async inspectFolder(path: string, progress?: (bytes: number, total: number) => void): Promise<{ manifest: PluginManifest; files: Map<string, Buffer> }> {
    const names = await regularFiles(path, pluginLimits.files + 1), manifest = validateManifest(JSON.parse((await boundedFile(join(path, 'ada-plugin.json'), pluginLimits.manifestBytes)).toString('utf8')));
    if (names.length !== manifest.files.length + 1 || names.some(name => name !== 'ada-plugin.json' && !manifest.files.some(file => file.path === name))) throw new Error('Plugin folder contains undeclared files.');
    const files = new Map<string, Buffer>(); let count = 0; const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
    for (const entry of manifest.files) { const content = await boundedFile(join(path, entry.path), entry.bytes); if (content.length !== entry.bytes || digest(content) !== entry.sha256) throw new Error('Plugin file integrity check failed.'); files.set(entry.path, content); count += content.length; progress?.(count, total); }
    return { manifest, files };
  }
  async publish(manifest: PluginManifest, files: Map<string, Buffer>, origin: PluginOrigin, signal: AbortSignal): Promise<PluginInstalled> {
    decodeArchive(encodeArchive(manifest, files)); signal.throwIfAborted(); await mkdir(this.root, { recursive: true });
    return withFileLock(join(this.root, 'store.lock'), async () => {
      const reference = { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) };
      for (const installed of await this.list(true)) if (installed.reference.id === reference.id && installed.reference.version === reference.version && !samePlugin(installed.reference, reference)) throw new Error('The installed plugin ID and version already identify different bytes.');
      const prior = await optionalJson<PluginInstalled['receipt']>(join(this.path(reference), 'receipt.json')).catch(() => null);
      let repair = false;
      if (prior) {
        try { const existing = await this.inspect(reference); if (prior.removedAt && origin.kind !== 'bundled') { delete prior.removedAt; await atomicJson(join(this.path(reference), 'receipt.json'), prior); existing.receipt = prior; } return existing; }
        catch { repair = true; }
      } else repair = await lstat(this.path(reference)).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      const staging = await mkdtemp(join(this.root, '.staging-'));
      try {
        await mkdir(join(staging, 'package'));
        for (const [path, bytes] of files) { signal.throwIfAborted(); const destination = join(staging, 'package', packagePath(path)); await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, bytes, { flag: 'wx' }); }
        await writeFile(join(staging, 'package', 'ada-plugin.json'), canonical(manifest), { flag: 'wx' });
        const receipt = { format: 1, package: reference, manifestDigest: reference.digest, origin, acquiredAt: new Date().toISOString() };
        await writeFile(join(staging, 'receipt.json'), canonical(receipt), { flag: 'wx' });
        await this.inspectFolder(join(staging, 'package')); signal.throwIfAborted();
        if (repair) {
          const quarantine = join(this.root, '.quarantine-' + reference.digest + '-' + crypto.randomUUID()); await rename(this.path(reference), quarantine);
          try { await rename(staging, this.path(reference)); } catch (error) { await rename(quarantine, this.path(reference)); throw error; }
        } else await rename(staging, this.path(reference));
      } finally { await rm(staging, { recursive: true, force: true }); }
      return this.inspect(reference);
    }, signal);
  }
  async catalog(url: string, signal: AbortSignal): Promise<PluginCatalog> {
    const raw: unknown = JSON.parse((await download(url, pluginLimits.catalogBytes, signal, this.options.fetch)).toString());
    if (!plainObject(raw)) throw new Error('Invalid plugin catalog.'); keys(raw, ['format', 'id', 'packages']);
    if (raw.format !== 1 || typeof raw.id !== 'string' || !Array.isArray(raw.packages) || raw.packages.length > 4096) throw new Error('Invalid plugin catalog.');
    const seen = new Set<string>();
    for (const item of raw.packages) {
      if (!plainObject(item)) throw new Error('Invalid catalog entry.'); keys(item, ['id', 'version', 'name', 'description', 'author', 'url', 'sha256', 'bytes']);
      if (item.author !== undefined && (typeof item.author !== 'string' || !item.author.trim() || item.author.length > 200 || /[\u0000-\u001f\u007f]/.test(item.author))) throw new Error('Invalid catalog author.');
      if (!pluginId(item.id) || !validVersion(item.version) || typeof item.name !== 'string' || typeof item.description !== 'string' || typeof item.url !== 'string' || !validDigest(item.sha256) || !Number.isSafeInteger(item.bytes) || Number(item.bytes) < 1 || Number(item.bytes) > pluginLimits.archiveBytes || seen.has(item.id + '@' + item.version)) throw new Error('Invalid catalog entry.');
      seen.add(item.id + '@' + item.version); const artifact = new URL(item.url); if (artifact.protocol !== 'https:' || artifact.username || artifact.password) throw new Error('Catalog artifact URL is invalid.');
    }
    return raw as PluginCatalog;
  }
  async acquire(source: PluginInstallSource, signal: AbortSignal): Promise<PluginInstalled> {
    const id = crypto.randomUUID(); this.progress({ id, phase: 'acquiring', at: new Date().toISOString() }); let completed = false;
    const progress = (bytes: number, totalBytes?: number) => this.progress({ id, phase: 'acquiring', bytes, totalBytes, at: new Date().toISOString() });
    try {
    let manifest: PluginManifest, files: Map<string, Buffer>, origin: PluginOrigin;
    if (source.kind === 'local') { ({ manifest, files } = await this.inspectFolder(resolve(source.path), progress)); origin = { kind: 'local', path: resolve(source.path) }; }
    else if (source.kind === 'archive' || source.kind === 'bundle') {
      if (source.kind === 'bundle' && (source.base64.length > Math.ceil(pluginLimits.archiveBytes / 3) * 4 || !isBase64(source.base64))) throw new Error('Invalid transferred plugin archive.');
      const bytes = source.kind === 'archive' ? await boundedFile(resolve(source.path), pluginLimits.archiveBytes) : Buffer.from(source.base64, 'base64'), archiveDigest = digest(bytes);
      if (source.sha256 !== undefined && source.sha256 !== archiveDigest) throw new Error('Plugin archive digest does not match.');
      ({ manifest, files } = decodeArchive(bytes)); origin = { kind: 'archive', ...(source.kind === 'archive' ? { path: resolve(source.path) } : {}), digest: archiveDigest };
    } else if (source.kind === 'catalog') {
      const catalog = await this.catalog(source.catalog, signal), item = catalog.packages.find(item => item.id === source.id && item.version === source.version);
      if (!item) throw new Error('Selected plugin version is not in the catalog.');
      if (source.sha256 !== undefined && (!validDigest(source.sha256) || item.sha256 !== source.sha256)) throw new Error('The reviewed catalog artifact changed. Check for updates again.');
      const bytes = await download(item.url, item.bytes, signal, this.options.fetch, progress);
      if (bytes.length !== item.bytes || digest(bytes) !== item.sha256) throw new Error('Catalog artifact integrity check failed.');
      ({ manifest, files } = decodeArchive(bytes)); if (manifest.id !== item.id || manifest.version !== item.version) throw new Error('Catalog identity does not match its package.');
      origin = { kind: 'catalog', catalog: source.catalog, artifact: item.url, digest: item.sha256 };
    } else {
      if (!this.options.git) throw new Error('Git acquisition requires an owned Git process runner.');
      if (source.commit !== undefined && !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(source.commit)) throw new Error('Select a full immutable Git commit.');
      const selector = source.commit ?? source.ref ?? 'HEAD';
      if (!selector || selector.length > 256 || selector.startsWith('-') || /[\s\x00-\x1f~^:?*\[\\]/.test(selector) || selector.includes('..') || selector.includes('@{') || selector.endsWith('.') || selector.endsWith('/') || selector.includes('//') || selector.split('/').some(part => part.startsWith('.') || part.endsWith('.lock'))) throw new Error('Choose a bounded Git branch, tag, ref or commit.');
      if (!isAbsolute(source.url)) { const url = new URL(source.url); if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Git sources must be local repositories or HTTPS URLs without embedded credentials.'); }
      const prefix = source.subdirectory ? packagePath(source.subdirectory) + '/' : '';
      await mkdir(this.root, { recursive: true }); const scratch = await mkdtemp(join(this.root, '.git-'));
      try {
        const git = (args: string[]) => this.options.git!(scratch, ['-c', 'core.hooksPath=', '-c', 'credential.helper=', '-c', 'core.autocrlf=false', ...args], signal);
        await git(['init', '--bare', '.']); await git(['fetch', '--no-tags', '--depth=1', '--no-recurse-submodules', '--', source.url, selector]);
        const commit = (await git(['rev-parse', 'FETCH_HEAD^{commit}'])).toString().trim(); if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(commit) || source.commit && commit !== source.commit) throw new Error('Git returned a different or invalid commit.');
        const rawManifest = await git(['show', commit + ':' + prefix + 'ada-plugin.json']); if (rawManifest.length > pluginLimits.manifestBytes) throw new Error('Git manifest exceeds its byte limit.');
        manifest = validateManifest(JSON.parse(rawManifest.toString())); files = new Map();
        const tree = (await git(['ls-tree', '-r', '-z', commit, '--', prefix || '.'])).toString('utf8').split('\0').filter(Boolean);
        const names = tree.map(entry => { const match = /^(100644|100755) blob [a-f0-9]+\t(.+)$/.exec(entry); if (!match || !match[2]!.startsWith(prefix)) throw new Error('Git plugins cannot contain links, submodules or special entries.'); return match[2]!.slice(prefix.length); });
        if (names.length !== manifest.files.length + 1 || names.some(path => path !== 'ada-plugin.json' && !manifest.files.some(file => file.path === path))) throw new Error('Git package contains undeclared files. Choose the package subdirectory.');
        let count = 0; const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
        for (const entry of manifest.files) { const bytes = await git(['show', commit + ':' + prefix + entry.path]); if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) throw new Error('Git package integrity check failed.'); files.set(entry.path, bytes); count += bytes.length; progress(count, total); }
        origin = { kind: 'git', url: source.url, commit, selector, ...(source.subdirectory ? { subdirectory: source.subdirectory } : {}) };
      } finally { await rm(scratch, { recursive: true, force: true }); }
    }
    this.progress({ id, phase: 'validating', packageId: manifest.id, at: new Date().toISOString() });
    const installed = await this.publish(manifest, files, origin, signal); completed = true; return installed;
    } finally { this.progress({ id, phase: completed ? 'complete' : 'failed', at: new Date().toISOString() }); }
  }
  async export(reference: PluginRef) { const item = await this.inspect(reference), { files } = await this.inspectFolder(item.path); return encodeArchive(item.manifest, files); }
  async uninstall(reference: PluginRef) {
    const path = this.path(reference), receipt = await optionalJson<PluginInstalled['receipt']>(join(path, 'receipt.json'));
    if (!receipt || !samePlugin(receipt.package, reference)) throw new Error('Plugin installation identity changed.');
    await withFileLock(join(this.root, 'store.lock'), async () => { receipt.removedAt = new Date().toISOString(); await atomicJson(join(path, 'receipt.json'), receipt); });
  }
  async remove(reference: PluginRef, protectedRefs: PluginRef[]) {
    if (protectedRefs.some(item => samePlugin(item, reference))) throw new Error('An active, previous or pending composition protects this package.');
    await withFileLock(join(this.root, 'store.lock'), async () => { await this.inspect(reference); await rm(this.path(reference), { recursive: true }); });
  }
}
