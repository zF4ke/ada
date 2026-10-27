export type DocumentFindPage = { page: number; recordId: string; revisionId: string; text: string; recordText: string };
const characterLimit = 16000;

export type DocumentFindRequest = { recordId: string; revisionId: string; queries: string[]; firstPage?: number; maxPages?: number };
export function documentFindRange(request: { queries?: unknown; firstPage?: unknown; maxPages?: unknown }) {
  const queries = parseDocumentFind(request.queries);
  if (!queries) throw new Error('Find requires one to six exact phrases.');
  const firstPage = request.firstPage === undefined ? 1 : request.firstPage, count = request.maxPages === undefined ? 200 : request.maxPages;
  if (typeof firstPage !== 'number' || !Number.isSafeInteger(firstPage) || firstPage < 1 ||
    typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 200)
    throw new Error('Find requires firstPage at least one and maxPages between 1 and 200.');
  return { firstPage, count, queries };
}

export function parseDocumentFind(value: unknown): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length < 1 || value.length > 6 || value.some(query => typeof query !== 'string' || query.length < 1 || query.length > 200))
    throw new Error('Find requires one to six exact phrases, each between 1 and 200 UTF-16 characters.');
  return value;
}

// Trim context inward when a budget boundary would otherwise split a surrogate pair.
const boundary = (text: string, position: number, start: boolean) => position > 0 && position < text.length &&
  /[\uDC00-\uDFFF]/.test(text[position]!) && /[\uD800-\uDBFF]/.test(text[position - 1]!) ? position + (start ? 1 : -1) : position;

/** Search only supplied parsed page bodies. Returned offsets address their exact retained records. */
export function findDocumentText(pages: DocumentFindPage[], phrases: string[]) {
  const queries = parseDocumentFind(phrases)!;
  if (!pages.length) throw new Error('Find requires an extracted page range.');
  const ordered = [...pages].sort((a, b) => a.page - b.page);
  const searchedPages = { firstPage: ordered[0]!.page, lastPage: ordered.at(-1)!.page };
  const allowance = Math.floor(characterLimit / queries.length);
  const matches = queries.map(query => {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
    for (const page of ordered) {
      const found = pattern.exec(page.text);
      if (!found) continue;
      if (!page.recordText.endsWith(page.text)) throw new Error('Extracted text no longer matches its retained page record.');
      const prefixLength = page.recordText.length - page.text.length, prefix = page.recordText.slice(0, prefixLength);
      const available = allowance - prefix.length;
      if (available < found[0].length) throw new Error('The retained page qualification exceeds the find excerpt budget.');
      const start = boundary(page.text, Math.max(0, found.index - Math.floor((available - found[0].length) / 4)), true);
      const end = boundary(page.text, Math.min(page.text.length, start + available), false);
      return { query, found: true as const, page: page.page, recordId: page.recordId, revisionId: page.revisionId,
        searchedPages, offsetUnit: 'utf16' as const, matchedAt: prefixLength + found.index, matchEnd: prefixLength + found.index + found[0].length,
        prefix, text: page.text.slice(start, end), range: { start: prefixLength + start, end: prefixLength + end, total: page.recordText.length,
          next: end < page.text.length ? prefixLength + end : null } };
    }
    return { query, found: false as const, searchedPages };
  });
  return { matches, findScope: { ...searchedPages, scope: 'parsed-page-range' as const,
    qualification: 'Only the admitted parsed page range was searched. A missing phrase does not establish absence elsewhere in this PDF or in visual content.' },
    excerptCharacterLimit: characterLimit, excerptCharacters: matches.reduce((total, match) => total + (match.found ? match.prefix.length + match.text.length : 0), 0) };
}
