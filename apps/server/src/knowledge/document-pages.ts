import { createHash } from 'node:crypto';
import type { KnowledgeChange, KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import { findDocumentText } from './document-find.ts';

export type DocumentTextExtraction = { parser: string; totalPages: number; pages: { page: number; text: string }[] };
export function documentIdentity(parts: unknown[]) {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export function documentPageChanges(record: KnowledgeRevision, extracted: DocumentTextExtraction): KnowledgeChange[] {
  if (record.content.kind !== 'asset') throw new Error('Document pages require original asset evidence.');
  const name = record.content.name;
  return extracted.pages.map(page => {
    const key = [record.recordId, record.revisionId, extracted.parser, 'text-v1', page.page];
    return { recordId: documentIdentity(['document-record', ...key]), revisionId: documentIdentity(['document-revision', ...key]), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', uncertainty: 'tentative',
        text: `PDF text extraction, page ${page.page} of ${extracted.totalPages}. Parser: ${extracted.parser}. Reading order and character decoding may be imperfect. No OCR or visual interpretation.\n\n${page.text || '[No text extracted. This page may be blank, scanned, or use unsupported text encoding.]'}`,
        scope: { mode: 'contextual', basis: 'inferred', description: `Extracted text from ${name}, page ${page.page}.`, entities: [record.recordId] } },
      links: [{ recordId: record.recordId, revisionId: record.revisionId, role: 'derived_from' }] };
  });
}

/** Search the complete parsed range but retain only the pages whose passages are returned. */
export function findDocumentPageChanges(record: KnowledgeRevision, extracted: DocumentTextExtraction, queries: string[]) {
  const all = documentPageChanges(record, extracted);
  const found = findDocumentText(extracted.pages.map((page, index) => {
    const change = all[index]!;
    if (change.content.kind !== 'statement') throw new Error('Extracted page text needs a retained interpretation.');
    return { ...page, recordId: change.recordId, revisionId: change.revisionId, recordText: change.content.text };
  }), queries);
  const matched = new Set(found.matches.flatMap(match => match.found ? [match.recordId] : []));
  return { ...found, changes: all.filter(change => matched.has(change.recordId)) };
}
