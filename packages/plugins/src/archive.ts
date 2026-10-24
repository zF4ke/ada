import type { PluginManifest } from '../../protocol/src/plugins.ts';
import { canonical, digest, isBase64, keys, plainObject } from './identity.ts';
import { pluginLimits, validateManifest } from './manifest.ts';

/** .ada-plugin archives carry inventoried bytes as bounded base64 JSON. No paths are extracted by an archive utility. */
export function decodeArchive(bytes: Buffer): { manifest: PluginManifest; files: Map<string, Buffer> } {
  if (bytes.length > pluginLimits.archiveBytes) throw new Error('Plugin archive exceeds its byte limit.');
  const archive: unknown = JSON.parse(bytes.toString('utf8'));
  if (!plainObject(archive)) throw new Error('Invalid .ada-plugin archive.'); keys(archive, ['format', 'manifest', 'files']);
  if (archive.format !== 1 || !Array.isArray(archive.files) || archive.files.length > pluginLimits.files) throw new Error('Invalid plugin archive inventory.');
  const manifest = validateManifest(archive.manifest), files = new Map<string, Buffer>(); let total = 0;
  for (const item of archive.files) {
    if (!plainObject(item)) throw new Error('Invalid archive file.'); keys(item, ['path', 'base64']);
    const entry = manifest.files.find(file => file.path === item.path);
    if (!entry || files.has(entry.path) || typeof item.base64 !== 'string' || item.base64.length > Math.ceil(pluginLimits.fileBytes / 3) * 4 || !isBase64(item.base64)) throw new Error('Invalid, duplicate or undeclared archive file.');
    const content = Buffer.from(item.base64, 'base64'); total += content.length;
    if (total > pluginLimits.packageBytes || content.length !== entry.bytes || digest(content) !== entry.sha256) throw new Error('Plugin archive integrity check failed.');
    files.set(entry.path, content);
  }
  if (files.size !== manifest.files.length) throw new Error('Plugin archive is incomplete.');
  return { manifest, files };
}
export function encodeArchive(manifest: PluginManifest, files: ReadonlyMap<string, Buffer>): Buffer {
  const result = Buffer.from(canonical({ format: 1, manifest, files: manifest.files.map(file => ({ path: file.path, base64: files.get(file.path)?.toString('base64') })) }));
  decodeArchive(result); return result;
}
