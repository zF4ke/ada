import { createHash, randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { imageMediaType } from './images.ts';
import type { WorkspaceFiles } from './files.ts';
import type { ToolExecution } from './tools.ts';

function identity(parts: unknown[]) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
/** Retain bytes independently of their later extraction or interpretation. */
export async function retainWorkspaceAsset(persistence: Persistence, directory: string, files: WorkspaceFiles, taskId: string,
  args: { path: string; purpose: string }, signal: AbortSignal, authorize: () => Promise<boolean>, imageOnly = false): Promise<ToolExecution> {
  const path = await files.path(args.path), stat = await lstat(path);
  if (!stat.isFile() || !stat.size || imageOnly && stat.size > 20_000_000) throw new Error(imageOnly ? 'Import a regular image file up to 20 MB.' : 'Import a nonempty regular file.');
  if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before file import.' } };
  const assets = new KnowledgeAssets(directory, persistence), asset = await assets.stageFile(path, signal);
  if (imageOnly && asset.bytes > 20_000_000) throw new Error('The image exceeds 20 MB.');
  const file = await assets.openVerified(asset.hash, asset.bytes, signal), prefix = Buffer.alloc(16);
  try { await file.read(prefix, 0, prefix.length, 0); } finally { await file.close(); }
  const imageType = imageMediaType(prefix), mediaType = imageType ?? (prefix.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : 'application/octet-stream');
  if (imageOnly && !imageType) throw new Error('Import a PNG, JPEG, WebP, or GIF image.');
  signal.throwIfAborted();
  if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before retaining file evidence.' } };
  const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import',
    text: JSON.stringify({ taskId, path: args.path, ...asset, mediaType }), external: { namespace: `ada/${imageOnly ? 'image' : 'asset'}-import/${taskId}`, id: `${args.path}/${asset.hash}` } } });
  const key = [source.recordId, args.purpose], commandId = identity(['asset-command', ...key]);
  const [record] = await persistence.knowledge('commit', { id: commandId, causeId: commandId, changes: [{ recordId: identity(['asset-record', ...key]),
    revisionId: identity(['asset-revision', ...key]), baseRevisionId: null,
    content: { kind: 'asset', name: args.path, mediaType, ...asset, purpose: args.purpose },
    links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
  return { outcome: 'succeeded', released: true, value: { recordId: record!.recordId, revisionId: record!.revisionId, mediaType, ...asset,
    interpretation: 'Original file retained. Its contents have not been extracted or interpreted.' } };
}
