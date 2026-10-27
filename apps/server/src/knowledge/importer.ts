import type { StoredReader } from '../../../../packages/security/src/files.ts';
import type { Persistence } from '../persistence.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';
import type { SourceContent } from '../../../../packages/protocol/src/knowledge.ts';
import type { WorkspaceFiles } from '../work/files.ts';
import type { ImportItem, ImportRequest, ImportProgress } from './import-store.ts';
import { KnowledgeAssets } from './assets.ts';
import { validateSource } from './content.ts';

const maximumLineBytes = 24_000_000;
export class SourceImportFailure extends Error {
  constructor(message: string, readonly progress: ImportProgress, cause: unknown) { super(message, { cause }); }
}
async function* lines(file: StoredReader, offset: number, signal: AbortSignal) {
  let parts: Buffer[] = [], length = 0, position = offset, start = offset;
  while (true) {
    signal.throwIfAborted();
    const next = Buffer.alloc(64 * 1024), { bytesRead } = await file.read(next, 0, next.length, position);
    const chunk = next.subarray(0, bytesRead);
    let consumed = 0, newline: number;
    while ((newline = chunk.indexOf(10, consumed)) >= 0) {
      const part = chunk.subarray(consumed, newline); length += part.length;
      if (length > maximumLineBytes) throw new Error(`Import record at byte ${start} is too large.`);
      parts.push(part);
      const end = position + newline + 1;
      yield { bytes: Buffer.concat(parts, length), start, end };
      parts = []; length = 0; start = end; consumed = newline + 1;
    }
    const remainder = chunk.subarray(consumed);
    if (remainder.length) { parts.push(remainder); length += remainder.length; }
    if (length > maximumLineBytes) throw new Error(`Import record at byte ${start} is too large.`);
    position += bytesRead;
    if (!bytesRead) { if (length) yield { bytes: Buffer.concat(parts, length), start, end: position }; return; }
  }
}
function jsonSource(text: string, namespace: string): SourceContent {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  const item = value as Record<string, unknown>;
  if (Object.keys(item).some(key => !['id', 'text', 'author', 'occurredAt'].includes(key))) throw new Error('Unsupported import fields. Preserve them with a format adapter instead of discarding them.');
  const source = { kind: 'source', origin: 'import', text: item.text, external: { namespace, id: item.id },
    ...(item.author !== undefined ? { author: item.author } : {}), ...(item.occurredAt !== undefined ? { occurredAt: item.occurredAt } : {}) };
  validateSource(source); return source;
}

/** One admitted operation streams bounded batches; only its final result needs another model call. */
export class SourceImporter {
  constructor(private readonly persistence: Pick<Persistence, 'knowledge' | 'importing'>, private readonly assets: KnowledgeAssets) {}
  async run(claim: TaskClaim, attemptId: string, request: ImportRequest, files: WorkspaceFiles, signal: AbortSignal) {
    const snapshot = await this.assets.stageFile(await files.path(request.path), signal);
    signal.throwIfAborted();
    let progress = await this.persistence.importing('begin', claim, attemptId, snapshot);
    if (progress.complete) return { progress };
    const file = await this.assets.openVerified(snapshot.hash, snapshot.bytes, signal);
    try {
      const decoder = new TextDecoder('utf8', { fatal: true, ignoreBOM: true });
      if (request.format === 'text') {
        if (snapshot.bytes > 16_000_000) throw new Error('A plain-text source is too large. Import an explicitly segmented JSONL file.');
        const buffer = Buffer.alloc(snapshot.bytes);
        let position = 0;
        while (position < buffer.length) {
          signal.throwIfAborted();
          const { bytesRead } = await file.read(buffer, position, buffer.length - position, position);
          if (!bytesRead) throw new Error('The source snapshot was truncated.');
          position += bytesRead;
        }
        const source: SourceContent = { kind: 'source', origin: 'import', text: decoder.decode(buffer), external: { namespace: request.namespace, id: request.path } };
        validateSource(source); signal.throwIfAborted();
        progress = await this.persistence.importing('page', claim, attemptId, { offset: 0, ordinal: 0 }, [{ start: 0, end: snapshot.bytes, source }], snapshot.bytes, true);
      } else {
        let items: ImportItem[] = [], end = progress.offset;
        const flush = async () => {
          signal.throwIfAborted();
          progress = await this.persistence.importing('page', claim, attemptId, { offset: progress.offset, ordinal: progress.ordinal }, items, end, end === snapshot.bytes);
          items = [];
        };
        for await (const line of lines(file, progress.offset, signal)) {
          let text = decoder.decode(line.bytes);
          if (line.start === 0 && text.startsWith('\uFEFF')) text = text.slice(1);
          if (text.trim()) {
            try { items.push({ start: line.start, end: line.end, source: jsonSource(text, request.namespace) }); }
            catch (error) { throw new Error(`Import stopped at byte ${line.start}: ${error instanceof Error ? error.message : 'Invalid source.'}`); }
          }
          end = line.end;
          if (items.length === 64 || end - progress.offset >= 1_000_000) await flush();
        }
        if (end > progress.offset) await flush();
      }
      return { progress };
    } catch (error) {
      signal.throwIfAborted();
      throw new SourceImportFailure(error instanceof Error ? error.message : 'The source import failed.', progress, error);
    } finally { await file.close(); }
  }
}
