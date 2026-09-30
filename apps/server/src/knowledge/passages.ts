import type { KnowledgeRevision, KnowledgeLink } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgePassage } from '../../../../packages/protocol/src/retrieval.ts';

type Range = { start: number; end: number };
const safeBoundary = (text: string, position: number) => position > 0 && position < text.length && /[\uDC00-\uDFFF]/.test(text[position]!) && /[\uD800-\uDBFF]/.test(text[position - 1]!) ? position - 1 : position;

/** Exact source slices include adjacent paragraphs so a matching sentence keeps its qualifications. */
export function sourcePassages(record: KnowledgeRevision, query: string, citations: KnowledgeLink[] = [], semantic: Range[] = []): KnowledgePassage[] {
  if (record.content.kind !== 'source') return [];
  const text = record.content.text;
  if (!text) return [];
  const paragraphs: Range[] = []; let start = 0;
  for (const match of text.matchAll(/(?:\r?\n[\t ]*){2,}/g)) { const end = match.index! + match[0].length; paragraphs.push({ start, end }); start = end; }
  if (start < text.length) paragraphs.push({ start, end: text.length });
  const tokens = [...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? [])];
  const ranked = paragraphs.map((range, index) => { const body = text.slice(range.start, range.end), hits = tokens.map(token => new RegExp(token, 'iu').exec(body)).filter(hit => hit !== null);
    const first = hits.sort((a, b) => a.index - b.index)[0];
    const anchor = first && range.end - range.start > 6000 ? { start: range.start + first.index, end: range.start + first.index + first[0].length } : range;
    return { ...anchor, index, score: hits.length }; })
    .filter(range => range.score > 0).sort((a, b) => b.score - a.score || a.start - b.start);
  const required = citations.filter(link => link.recordId === record.recordId && (!link.revisionId || link.revisionId === record.revisionId) && link.span)
    .map(link => ({ start: link.span!.start, end: link.span!.end }));
  const matches = text.length <= 6000 ? [{ start: 0, end: text.length }] : [...required, ...semantic.slice(0, 3), ...ranked.slice(0, 3),
    ...(!required.length && !semantic.length && !ranked.length ? [{ start: 0, end: Math.min(3000, text.length) }] : [])];
  const windows = matches.map(range => {
    const first = paragraphs.findIndex(block => block.end > range.start), last = paragraphs.findIndex(block => block.end >= range.end);
    const before = paragraphs[Math.max(0, first - 1)]?.start ?? range.start;
    const after = paragraphs[Math.min(paragraphs.length - 1, Math.max(first, last) + 1)]?.end ?? range.end;
    return { start: safeBoundary(text, Math.max(before, range.start - 1800)), end: safeBoundary(text, Math.min(after, Math.max(range.end, range.start + 3000) + 1800)) };
  }).sort((a, b) => a.start - b.start);
  const combined: Range[] = [];
  for (const range of windows) { const previous = combined.at(-1); if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end); else combined.push({ ...range }); }
  return combined.map(range => ({ recordId: record.recordId, revisionId: record.revisionId, ...range, text: text.slice(range.start, range.end),
    totalLength: text.length, complete: range.start === 0 && range.end === text.length, offsetUnit: 'utf16' }));
}
