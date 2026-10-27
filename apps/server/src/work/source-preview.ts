const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
function prefix(text: string, limit: number) {
  let end = Math.min(text.length, limit);
  if (/[\uD800-\uDBFF]/.test(text[end - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end--;
  return text.slice(0, end);
}
function excerpt(value: Record<string, unknown>, text: string, limit: number, focus?: number) {
  const original = object(value.range), start = typeof original?.start === 'number' ? original.start : 0;
  const total = typeof original?.total === 'number' ? original.total : start + text.length;
  let offset = typeof focus === 'number' && focus >= start && focus < start + text.length ? Math.max(0, focus - start - Math.floor(limit / 4)) : 0;
  if (/[\uDC00-\uDFFF]/.test(text[offset] ?? '') && /[\uD800-\uDBFF]/.test(text[offset - 1] ?? '')) offset--;
  const visible = prefix(text.slice(offset), limit), from = start + offset, end = from + visible.length;
  return { text: visible, textTruncated: value.textTruncated === true || from > 0 || end < total,
    range: { start: from, end, total, next: end < total ? end : null }, nextOffset: end < total ? end : null };
}
function sourcePreview(source: Record<string, unknown>, limit: number, structuredText?: string) {
  const result: Record<string, unknown> = {};
  for (const key of ['url', 'requestedUrl', 'status', 'hash', 'bytes', 'contentType', 'retrievedAt', 'retrieval', 'ok', 'retained', 'missingFields', 'format', 'readable', 'untrusted', 'textFormat', 'dataOmitted', 'jsonFragment']) {
    if (Object.hasOwn(source, key) && (key !== 'requestedUrl' || source.requestedUrl !== source.url)) result[key] = source[key];
  }
  for (const key of ['title', 'error', 'instruction', 'qualification']) if (typeof source[key] === 'string') {
    const text = prefix(source[key], 512); result[key] = text;
    if (text.length < source[key].length || source[`${key}Truncated`] === true) result[`${key}Truncated`] = true;
  }
  if (typeof source.text === 'string') {
    const visible = excerpt(source, source.text, limit); Object.assign(result, visible);
    if (source.textFormat === 'json') result.jsonFragment = visible.range.start !== 0 || visible.range.next !== null;
  }
  else if (Object.hasOwn(source, 'data')) {
    const text = structuredText;
    if (typeof text === 'string') {
      const visible = excerpt(source, text, limit);
      Object.assign(result, visible, { textFormat: 'json', dataOmitted: true, jsonFragment: visible.range.start !== 0 || visible.range.next !== null });
    }
  }
  if (Array.isArray(source.matches)) {
    const matches = source.matches.map(object).filter((match): match is Record<string, unknown> => Boolean(match));
    const each = Math.floor(limit / Math.max(1, matches.filter(match => typeof match.text === 'string').length));
    result.matches = matches.map(match => ({ query: match.query, found: match.found,
      ...(Object.hasOwn(match, 'matchedAt') ? { matchedAt: match.matchedAt } : {}),
      ...(typeof match.text === 'string' ? excerpt(match, match.text, each, typeof match.matchedAt === 'number' ? match.matchedAt : undefined) : {}) }));
  }
  return result;
}

/** Source identities stay exact; excerpts share one budget and never replace retained originals. */
export function previewSourceBatch(value: Record<string, unknown>, maximumBytes: number) {
  if (!Array.isArray(value.sources)) return undefined;
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 512) throw new RangeError('Source previews need at least 512 bytes.');
  const sources = value.sources.map(object).filter((source): source is Record<string, unknown> => Boolean(source));
  const previouslyOmitted = value.sourcePreview === true && Number.isSafeInteger(value.sourcesOmitted) && Number(value.sourcesOmitted) >= 0 ? Number(value.sourcesOmitted) : 0;
  const total = sources.length + previouslyOmitted;
  const qualification = 'Source excerpts are incomplete when textTruncated, jsonFragment or sourcesOmitted is set. Continue the same source request at range.next with its hash and original selector/JSON field selection, or read the exact retained task receipt. PDF bytes remain unread until extraction.';
  const envelope = (items: Record<string, unknown>[]) => ({ sources: items, sourceCount: total, sourcesOmitted: total - items.length,
    sourcePreview: true, sourcePreviewQualification: qualification });
  if (value.sourcePreview === true) {
    const unchanged = envelope(sources);
    if (bytes(unchanged) <= maximumBytes) return unchanged;
  }
  const prepared = sources.map(source => ({ source, structuredText: Object.hasOwn(source, 'data') ? JSON.stringify(source.data, null, 2) : undefined }));
  let selected = prepared;
  const preview = (limit: number) => envelope(selected.map(({ source, structuredText }) => sourcePreview(source, limit, structuredText)));
  if (bytes(preview(64)) > maximumBytes) {
    selected = [];
    for (const item of [...prepared.filter(item => item.source.ok === true), ...prepared.filter(item => item.source.ok !== true)]) {
      selected.push(item);
      if (bytes(preview(64)) > maximumBytes) selected.pop();
    }
  }
  const longest = selected.reduce((maximum, { source, structuredText }) => {
    const matches = Array.isArray(source.matches) ? source.matches.map(object).filter((match): match is Record<string, unknown> => Boolean(match) && typeof match?.text === 'string') : [];
    return Math.max(maximum, typeof source.text === 'string' ? source.text.length : structuredText?.length ?? 0,
      ...matches.map(match => String(match.text).length * matches.length));
  }, 0);
  let low = 0, high = longest, result = preview(Math.min(64, longest));
  while (low <= high) {
    const middle = Math.floor((low + high) / 2), candidate = preview(middle);
    if (bytes(candidate) <= maximumBytes) { result = candidate; low = middle + 1; }
    else high = middle - 1;
  }
  return result;
}
