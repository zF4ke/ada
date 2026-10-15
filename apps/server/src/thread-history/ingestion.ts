import { randomUUID } from 'node:crypto';
import type { SourceContent } from '../../../../packages/protocol/src/knowledge.ts';
import type { Persistence } from '../persistence.ts';
import { LocalThreadHistory } from './service.ts';
import { historyCursor, ThreadHistoryError } from './types.ts';
import type { ThreadHistoryProvider } from './types.ts';
import type { ThreadHistoryListOptions } from '../../../../packages/protocol/src/thread-history.ts';

/** Captures selected message pages as original evidence, without creating owner tasks. */
export class LocalThreadIngestion {
  constructor(private readonly persistence: Pick<Persistence, 'knowledge' | 'search'>,
    private readonly history = new LocalThreadHistory(), private readonly changed: () => void = () => {}) {}

  preview(provider: ThreadHistoryProvider, options: ThreadHistoryListOptions = {}) {
    return this.history.previewPage(provider, options);
  }

  search(provider: ThreadHistoryProvider, query: string, options: ThreadHistoryListOptions = {}) {
    return this.history.search(provider, query, options);
  }

  page(provider: ThreadHistoryProvider, id: string, cursor = 0, through?: number) {
    const thread = this.history.canonicalThread(provider, id);
    if (cursor && (thread.provider !== provider || thread.id !== id)) throw new ThreadHistoryError('This thread is also saved in T3 Code. Continue using the provider and thread identity returned by the first page, with its cursor.');
    const page = this.history.page(thread, historyCursor(cursor), {}, through);
    return { thread, namespace: page.namespace, records: page.records, nextCursor: page.nextCursor };
  }

  async importPage(provider: ThreadHistoryProvider, id: string, cursor = 0,
    control?: { signal: AbortSignal; authorize: () => Promise<boolean>; throughCursor?: number; causeId?: string }) {
    control?.signal.throwIfAborted();
    const thread = this.history.canonicalThread(provider, id);
    if (cursor && (thread.provider !== provider || thread.id !== id)) throw new ThreadHistoryError('Continue importing with the provider and thread identity returned by the first page, with its cursor.');
    const page = this.page(thread.provider, thread.id, cursor, control?.throughCursor), causeId = control?.causeId ?? randomUUID();
    const records: { externalId: string; recordId: string; revisionId: string }[] = [];
    let imported = 0, unchanged = 0;
    try {
      for (const { id: externalId, ...message } of page.records) {
        control?.signal.throwIfAborted();
        const source: SourceContent = { kind: 'source', origin: 'import', ...message, external: { namespace: page.namespace, id: externalId } };
        const previous = await this.persistence.knowledge('sourceIdentity', page.namespace, externalId);
        const old = previous?.content;
        if (previous && old?.kind === 'source' && old.origin === source.origin && old.text === source.text &&
          old.author === source.author && old.occurredAt === source.occurredAt && old.attachments === undefined &&
          old.external?.namespace === source.external!.namespace && old.external.id === externalId) {
          unchanged++;
          records.push({ externalId, recordId: previous.recordId, revisionId: previous.revisionId });
          continue;
        }
        if (control && !await control.authorize()) throw new ThreadHistoryError('The task stopped before importing the next message. Already imported messages remain saved.');
        control?.signal.throwIfAborted();
        const record = await this.persistence.knowledge('capture', { id: randomUUID(), causeId, source,
          ...(previous ? { baseRevisionId: previous.revisionId } : {}) });
        if (record.revisionId === previous?.revisionId) unchanged++; else imported++;
        records.push({ externalId, recordId: record.recordId, revisionId: record.revisionId });
      }
    } finally {
      // Repeating the page recovers committed records after interruption through source identity deduplication.
      if (imported) {
        try { await this.persistence.search('synchronize'); } finally { this.changed(); }
      }
    }
    return { thread, imported, unchanged, nextCursor: page.nextCursor, records };
  }
}
