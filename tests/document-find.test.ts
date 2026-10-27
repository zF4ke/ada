import test from 'node:test';
import assert from 'node:assert/strict';
import { documentFindRange, findDocumentText, parseDocumentFind, type DocumentFindPage } from '../apps/server/src/knowledge/document-find.ts';

function page(number: number, text: string): DocumentFindPage {
  const prefix = `PDF text extraction, page ${number}. Reading order may be imperfect. No OCR.\n\n`;
  return { page: number, recordId: `record-${number}`, revisionId: `revision-${number}`, text, recordText: prefix + text };
}
function assertSurrogates(text: string) {
  for (let position = 0; position < text.length; position++) {
    const unit = text.charCodeAt(position);
    if (unit >= 0xd800 && unit <= 0xdbff) { assert.ok(text.charCodeAt(++position) >= 0xdc00 && text.charCodeAt(position) <= 0xdfff); }
    else assert.ok(unit < 0xdc00 || unit > 0xdfff);
  }
}

test('document find returns first literal case-insensitive matches in the admitted page range', () => {
  const earlier = page(2, 'First [VALUE]. Later [value].'), later = page(3, '[VALUE] again.');
  const result = findDocumentText([later, earlier], ['[value]', 'outside range', 'No OCR']);
  const match = result.matches[0]!; assert.equal(match.found, true);
  if (!match.found) throw Error('Expected match');
  assert.equal(match.page, 2); assert.equal(match.recordId, earlier.recordId); assert.equal(match.revisionId, earlier.revisionId);
  assert.equal(match.matchedAt, earlier.recordText.indexOf('[VALUE]')); assert.equal(match.matchEnd, match.matchedAt + '[VALUE]'.length);
  assert.equal(earlier.recordText.slice(match.range.start, match.range.end), match.text);
  assert.match(match.prefix, /Reading order may be imperfect/); assert.match(match.prefix, /No OCR/);
  assert.deepEqual(result.matches.slice(1), [
    { query: 'outside range', found: false, searchedPages: { firstPage: 2, lastPage: 3 } },
    { query: 'No OCR', found: false, searchedPages: { firstPage: 2, lastPage: 3 } },
  ]);
  assert.equal(result.findScope.scope, 'parsed-page-range'); assert.match(result.findScope.qualification, /absence elsewhere/);
});

test('Unicode case matching preserves original UTF-16 offsets despite case expansion before a match', () => {
  const source = page(7, 'İ 😀 preceding text. \u{10400} and Σ are letters.');
  const result = findDocumentText([source], ['\u{10428}', 'ς', 'preceding']);
  for (const [index, expected] of ['\u{10400}', 'Σ', 'preceding'].entries()) {
    const match = result.matches[index]!; assert.equal(match.found, true);
    if (!match.found) throw Error('Expected Unicode match');
    assert.equal(match.offsetUnit, 'utf16'); assert.equal(match.matchedAt, source.recordText.indexOf(expected));
    assert.equal(source.recordText.slice(match.matchedAt, match.matchEnd), expected);
    assert.equal(source.recordText.slice(match.range.start, match.range.end), match.text);
  }
});

test('all find passages and qualification prefixes share one 16000-character budget without broken Unicode', () => {
  const phrases = ['north', 'east', 'south', 'west', 'centre', 'edge'];
  const source = page(1, '😀'.repeat(2000) + phrases.join(' 😀'.repeat(700)) + '😀'.repeat(5000));
  const result = findDocumentText([source], phrases);
  assert.equal(result.excerptCharacterLimit, 16000); assert.ok(result.excerptCharacters <= 16000);
  assert.equal(result.excerptCharacters, result.matches.reduce((sum, match) => sum + (match.found ? match.text.length + match.prefix.length : 0), 0));
  for (const match of result.matches) {
    assert.equal(match.found, true); if (!match.found) throw Error('Expected match');
    assertSurrogates(match.text); assert.ok(match.text.includes(match.query));
    assert.equal(source.recordText.slice(match.range.start, match.range.end), match.text);
    assert.ok(match.matchedAt >= match.range.start && match.matchEnd <= match.range.end);
  }
});

test('missing phrases do not search blank-page placeholders or join text across pages', () => {
  const blank = page(4, ''); blank.recordText += '[No text extracted. This page may be scanned.]';
  const result = findDocumentText([page(2, 'ending with a cross'), page(3, 'page phrase'), blank], ['crosspage', 'No text extracted', 'scanned']);
  assert.ok(result.matches.every(match => !match.found));
  assert.deepEqual(result.findScope.firstPage, 2); assert.equal(result.findScope.lastPage, 4);
});

test('find validation rejects malformed or oversized queries and inconsistent record offsets', () => {
  assert.equal(parseDocumentFind(undefined), undefined);
  for (const invalid of [null, [], Array(7).fill('phrase'), [5], [''], ['x'.repeat(201)]]) assert.throws(() => parseDocumentFind(invalid), /one to six/);
  assert.deepEqual(parseDocumentFind(Array(6).fill('phrase')), Array(6).fill('phrase'));
  const broken = page(1, 'retained text'); broken.recordText = 'different text';
  assert.throws(() => findDocumentText([broken], ['retained']), /no longer matches/);
  assert.throws(() => findDocumentText([], ['phrase']), /page range/);
});

test('document search defaults to 200 pages and continues directly at nextPage', () => {
  assert.deepEqual(documentFindRange({ queries: ['phrase'] }), { firstPage: 1, count: 200, queries: ['phrase'] });
  assert.deepEqual(documentFindRange({ queries: ['phrase'], firstPage: 201, maxPages: 1 }), { firstPage: 201, count: 1, queries: ['phrase'] });
  for (const request of [{}, { queries: [] }, { queries: ['x'], firstPage: 0 }, { queries: ['x'], maxPages: 201 },
    { queries: ['x'], maxPages: 0 }, { queries: ['x'], firstPage: null }, { queries: ['x'], maxPages: null },
    { queries: ['x'], firstPage: 1.5 }, { queries: ['x'], firstPage: Number.MAX_SAFE_INTEGER + 1 }])
    assert.throws(() => documentFindRange(request));
});
