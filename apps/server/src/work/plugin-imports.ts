import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginImportBroker } from '../plugins/brokers.ts';
import type { Persistence } from '../persistence.ts';
import { WorkspaceFiles, type FileReference } from './files.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { retainWorkspaceAsset } from './assets.ts';
import type { StoredReader } from '../../../../packages/security/src/files.ts';

type Stream = { taskId: string; attemptId: string; push(chunk: Buffer): Promise<void>; end(error?: Error): void; result: Promise<FileReference> };
/** Workers retain evidence through admitted, bounded requests. They never open the knowledge database. */
export function pluginImportBroker(persistence: Persistence, directory: string): PluginImportBroker {
  const streams = new Map<string, Stream>();
  const readers = new Map<string, { value: Promise<StoredReader>; close(): Promise<void> }>();
  const broker: PluginImportBroker = async (input, context) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid plugin import.');
    const value = input as Record<string, unknown>, action = value.action;
    const files = new WorkspaceFiles(join(directory, 'workspaces', context.taskId)); await files.initialize();
    context.signal.throwIfAborted(); if (!await context.authorize()) throw new Error('Import authority changed.');
    const path = () => { if (typeof value.path !== 'string') throw new Error('Choose a workspace path.'); return value.path; };
    if (action === 'resource') { if (!['read', 'write'].includes(String(value.mode))) throw new Error('Invalid resource access.'); return files.resource(path(), value.mode as 'read' | 'write'); }
    if (action === 'stat') { const info = await lstat(await files.path(path())); return { file: info.isFile(), bytes: info.size }; }
    if (context.phase !== 'execute') throw new Error('Preparation and recovery cannot retain new evidence.');
    if (action === 'asset-retain') {
      if (typeof value.purpose !== 'string' || !value.purpose || value.purpose.length > 4000) throw new Error('Describe this original.');
      const result = await retainWorkspaceAsset(persistence, directory, files, context.taskId, { path: path(), purpose: value.purpose }, context.signal, context.authorize);
      if (result.outcome !== 'succeeded') throw new Error('File retention stopped. Previously retained originals remain.'); return result.value;
    }
    if (action === 'asset-read') {
      if (typeof value.hash !== 'string' || !/^[a-f0-9]{64}$/.test(value.hash) || !Number.isSafeInteger(value.bytes) || Number(value.bytes) < 0 || !Number.isSafeInteger(value.offset) || Number(value.offset) < 0 || !Number.isSafeInteger(value.length) || Number(value.length) < 1 || Number(value.length) > 32768) throw new Error('Invalid retained asset range.');
      const key = `${context.taskId}/${context.attemptId}/${value.hash}`;
      let retained = readers.get(key);
      if (!retained) {
        const opened = new KnowledgeAssets(directory, persistence).openVerified(value.hash, Number(value.bytes), context.signal);
        const close = async () => { readers.delete(key); context.signal.removeEventListener('abort', abort); await opened.then(reader => reader.close(), () => undefined); };
        const abort = () => { void close(); }; context.signal.addEventListener('abort', abort, { once: true });
        retained = { value: opened, close }; readers.set(key, retained);
      }
      const reader = await retained.value, buffer = Buffer.alloc(Number(value.length)), result = await reader.read(buffer, 0, buffer.length, Number(value.offset));
      if (!result.bytesRead) await retained.close();
      return { base64: buffer.subarray(0, result.bytesRead).toString('base64') };
    }
    if (action === 'asset-close') { if (typeof value.hash !== 'string') throw new Error('Choose a retained asset.'); await readers.get(`${context.taskId}/${context.attemptId}/${value.hash}`)?.close(); return null; }
    const namespace = (candidate: unknown) => {
      if (typeof candidate !== 'string' || candidate.length > 1000 || !context.importNamespaces.some(prefix => candidate.startsWith(prefix))) throw new Error('This source namespace is outside the plugin grant.'); return candidate;
    };
    if (action === 'source-identity') { if (typeof value.id !== 'string' || !value.id || value.id.length > 1000) throw new Error('Invalid external identity.'); return persistence.knowledge('sourceIdentity', namespace(value.namespace), value.id); }
    if (action === 'source-capture') {
      const request = value.value as { baseRevisionId?: string; source?: { text?: string; author?: string; occurredAt?: string; external?: { namespace?: string; id?: string } } } | undefined;
      if (!request?.source?.external || typeof request.source.external.id !== 'string' || !request.source.external.id || typeof request.source.text !== 'string' || Buffer.byteLength(request.source.text) > 4_000_000) throw new Error('Invalid external source.');
      return persistence.knowledge('capture', { id: randomUUID(), causeId: context.attemptId, ...(request.baseRevisionId ? { baseRevisionId: request.baseRevisionId } : {}), source: { kind: 'source', origin: 'import', text: request.source.text,
        ...(request.source.author ? { author: request.source.author } : {}), ...(request.source.occurredAt ? { occurredAt: request.source.occurredAt } : {}), external: { namespace: namespace(request.source.external.namespace), id: request.source.external.id } } });
    }
    if (action === 'file-begin') {
      const id = randomUUID(); let pending: { chunk?: Buffer; resolve(): void; reject(error: Error): void } | undefined, wake: (() => void) | undefined, ended = false, failed: Error | undefined;
      const chunks = async function* () { while (true) { if (!pending && !ended) await new Promise<void>(resolve => { wake = resolve; }); if (failed) throw failed; if (pending) { const item = pending; pending = undefined; yield item.chunk!; item.resolve(); } else if (ended) return; } };
      const end = (error?: Error) => { ended = true; failed = error; if (error && pending) { pending.reject(error); pending = undefined; } wake?.(); };
      const abort = () => end(new Error('Plugin output cancelled.')); context.signal.addEventListener('abort', abort, { once: true });
      const result = files.createStream(path(), chunks(), context.signal, undefined, context.authorize).finally(() => { streams.delete(id); context.signal.removeEventListener('abort', abort); });
      void result.catch(error => { end(error instanceof Error ? error : new Error('Output failed.')); });
      streams.set(id, { taskId: context.taskId, attemptId: context.attemptId, result, end, push: chunk => new Promise((resolve, reject) => { if (ended || pending) { reject(new Error('Output stream is not ready.')); return; } pending = { chunk, resolve, reject }; wake?.(); }) }); return { id };
    }
    const stream = typeof value.id === 'string' ? streams.get(value.id) : undefined;
    if (!stream || stream.taskId !== context.taskId || stream.attemptId !== context.attemptId) throw new Error('This output does not belong to the admitted operation.');
    if (action === 'file-write') { if (typeof value.base64 !== 'string' || value.base64.length > 44000) throw new Error('Plugin output chunk exceeds its limit.'); await stream.push(Buffer.from(value.base64, 'base64')); return null; }
    if (action === 'file-finish') { stream.end(); return stream.result; }
    if (action === 'file-abort') { stream.end(new Error('Plugin output abandoned.')); await stream.result.catch(() => undefined); return null; }
    throw new Error('Unsupported plugin import request.');
  };
  return Object.assign(broker, { async settle(context: { taskId: string; attemptId: string }) {
    const owned = [...streams.values()].filter(stream => stream.taskId === context.taskId && stream.attemptId === context.attemptId);
    for (const stream of owned) stream.end(new Error('Plugin invocation finished before its output was published.'));
    const prefix = `${context.taskId}/${context.attemptId}/`;
    const closed = await Promise.allSettled([...owned.map(stream => stream.result), ...[...readers].filter(([key]) => key.startsWith(prefix)).map(([, reader]) => reader.close())]);
    return closed.every(item => item.status === 'fulfilled');
  } });
}
