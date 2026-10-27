import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { previewSourceBatch } from '../apps/server/src/work/source-preview.ts';
import { projectTaskHistory, omittedTaskReceipt } from '../apps/server/src/work/history-projection.ts';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

const tool = { type: 'function' as const, function: { name: 'read_task_history', description: 'Read exact retained evidence.', parameters: {} } };
function source(index: number, text = `Verified project ${index}. ` + 'Original evidence 🧠. '.repeat(2000)) {
  return { requestedUrl: `https://fixture.test/project/${index}`, url: `https://fixture.test/project/${index}`, status: 200, ok: true,
    hash: String(index).repeat(64), bytes: Buffer.byteLength(text), contentType: 'text/plain', retrievedAt: '2026-10-27T18:00:00Z', text,
    range: { start: 0, end: text.length, total: text.length, next: null }, untrusted: true,
    retained: { source: { recordId: `source-${index}`, revisionId: `revision-${index}` },
      original: { recordId: `asset-${index}`, revisionId: `asset-revision-${index}`, hash: String(index).repeat(64), bytes: Buffer.byteLength(text) } } };
}
function request(sources: unknown[]) {
  const operationId = randomUUID(), value = { operationId, outcome: 'succeeded', result: { sources, partial: false } };
  const messages: ChatMessage[] = [{ role: 'user', content: 'Compare these independent projects using their original evidence.' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'sources', type: 'function', function: { name: 'read_web_sources', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'sources', content: JSON.stringify(value) }];
  return { messages, tools: [tool] };
}
const receipt = (value: { messages: ChatMessage[] }) => JSON.parse(String(value.messages.find(message => message.tool_call_id === 'sources')!.content));

test('hosted article previews keep publisher failure separate from reader success and freshness', () => {
  const retrieval={provider:'jina-reader',transportUrl:'https://r.jina.ai/https://publisher.org/article',transportStatus:200,directStatus:403,
    upstreamStatus:null,freshness:'unverified',format:'hosted-markdown',qualification:'The hosted copy does not establish live publisher state.'};
  const hosted={...source(1),status:403,retrieval,qualification:retrieval.qualification};
  for(const maximum of [1800,4000,12000]) {
    const projected=previewSourceBatch({sources:[hosted]},maximum)!;
    assert.ok(Buffer.byteLength(JSON.stringify(projected))<=maximum);
    assert.equal(projected.sources.length,1);
    assert.deepEqual(projected.sources[0]!.retrieval,retrieval);
    assert.equal(projected.sources[0]!.status,403);assert.equal(projected.sources[0]!.qualification,retrieval.qualification);
  }
});

test('a fresh oversized batch keeps every ordinary source identity and useful excerpts instead of an empty receipt', () => {
  const sources = Array.from({ length: 6 }, (_, index) => source(index)), input = request(sources), original = JSON.stringify(input);
  const result = receipt(projectTaskHistory(input));
  assert.equal(result.resultOmitted, true); assert.equal(result.result.sourceCount, 6); assert.equal(result.result.sourcesOmitted, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 32 * 1024);
  assert.ok(result.result.sources.reduce((total: number, visible: { text: string }) => total + visible.text.length, 0) > 20000);
  for (const [index, visible] of result.result.sources.entries()) {
    assert.equal(visible.url, sources[index]!.url); assert.equal(visible.status, 200); assert.equal(visible.hash, sources[index]!.hash);
    assert.deepEqual(visible.retained, sources[index]!.retained); assert.ok(visible.text.length >= 64);
    assert.equal(visible.text, sources[index]!.text.slice(0, visible.range.end));
    assert.equal(visible.range.total, sources[index]!.text.length); assert.equal(visible.nextOffset, visible.range.end);
    assert.equal(visible.textTruncated, true);
  }
  assert.equal(JSON.stringify(input), original);
});

test('JSON previews preserve false, zero and missing-field qualifications and label fragments with exact text ranges', () => {
  const data = { projects: Array.from({ length: 500 }, (_, index) => ({ index, enabled: false, count: 0, absent: null })) }, text = JSON.stringify(data, null, 2);
  const projected = previewSourceBatch({ sources: [{ url: 'https://fixture.test/data', ok: true, status: 200, hash: 'a'.repeat(64),
    data, missingFields: ['absent'], range: { start: 0, end: text.length, total: text.length, next: null } }] }, 2000)!;
  const value = projected.sources[0]!;
  assert.equal(Object.hasOwn(value, 'data'), false); assert.equal(value.dataOmitted, true); assert.equal(value.textFormat, 'json');
  assert.equal(value.jsonFragment, true); assert.equal(value.textTruncated, true); assert.deepEqual(value.missingFields, ['absent']);
  const range = value.range as { start: number; end: number; total: number; next: number };
  assert.equal(value.text, text.slice(range.start, range.end)); assert.equal(range.total, text.length); assert.equal(range.next, range.end);
  assert.match(String(value.text), /"enabled": false/); assert.match(String(value.text), /"count": 0/);
  const scalars = previewSourceBatch({ sources: [0, false, null].map((data, index) => ({ url: `https://fixture.test/${index}`, ok: true, data })) }, 2000)!;
  assert.deepEqual(scalars.sources.map(item => item.text), ['0', 'false', 'null']);
  assert.ok(scalars.sources.every(item => item.jsonFragment === false && item.textTruncated === false));
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) <= 2000);
});

test('find previews retain found and missing matches with exact offsets and PDF bytes remain unread', () => {
  const text = '🧠 Method sample. '.repeat(2000), start = 70000;
  const value = previewSourceBatch({ sources: [{ url: 'https://fixture.test/find', ok: true, hash: 'b'.repeat(64), missingFields: ['unavailable'],
    matches: [{ query: 'Method', found: true, matchedAt: start + 3, text, range: { start, end: start + text.length, total: 200000, next: start + text.length } },
      { query: 'absent', found: false }] },
    { url: 'https://fixture.test/document.pdf', ok: true, readable: false, format: 'pdf', retained: { original: { recordId: 'pdf', revisionId: 'exact' } },
      instruction: 'PDF bytes are retained but unread. Use extract_document with retained.original.recordId and revisionId.', untrusted: true }] }, 3000)!;
  const matches = value.sources[0]!.matches as Record<string, any>[];
  assert.equal(matches[0]!.found, true); assert.equal(matches[0]!.matchedAt, start + 3);
  assert.equal(matches[0]!.range.start, start); assert.equal(matches[0]!.text, text.slice(0, matches[0]!.range.end - start));
  assert.equal(matches[0]!.nextOffset, matches[0]!.range.end); assert.equal(matches[0]!.textTruncated, true);
  assert.deepEqual(matches[1], { query: 'absent', found: false });
  const pdf = value.sources[1]!; assert.equal(pdf.readable, false); assert.equal(pdf.format, 'pdf');
  assert.equal(pdf.text, undefined); assert.match(String(pdf.instruction), /extract_document/); assert.deepEqual(pdf.retained, { original: { recordId: 'pdf', revisionId: 'exact' } });
});

test('a shared byte limit omits entire oversized identities and reports the remaining source count', () => {
  const huge = 'https://fixture.test/' + 'long'.repeat(1000);
  const sources = [source(0), { ...source(1), url: huge, requestedUrl: huge }, ...Array.from({ length: 6 }, (_, index) => source(index + 2))];
  const value = previewSourceBatch({ sources }, 2000)!;
  assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 2000); assert.equal(value.sourceCount, 8);
  assert.equal(value.sourcesOmitted, 8 - value.sources.length); assert.ok(value.sourcesOmitted > 0);
  assert.ok(value.sources.length > 0 && value.sources.some(item => typeof item.text === 'string' && item.text.length > 0));
  assert.ok(value.sources.every(item => sources.some(original => original.url === item.url)));
  assert.ok(!JSON.stringify(value).includes(huge.slice(0, 1000)));
  assert.deepEqual(previewSourceBatch(value, 2000), value);
});

test('reduced find excerpts include the actual hit and preserve Unicode-safe shifted ranges', () => {
  const matches = ['Participants', 'Results', 'Limitations'].map(query => {
    const text = 'x'.repeat(4914) + '🧠' + 'x'.repeat(84) + query + ' Actual finding.'.repeat(1000);
    return { query, found: true, matchedAt: 5000, text, range: { start: 0, end: text.length, total: 50000, next: text.length } };
  });
  const result = previewSourceBatch({ sources: [{ url: 'https://fixture.test/paper', ok: true, matches }] }, 8000)!;
  for (const [index, value] of (result.sources[0]!.matches as Record<string, any>[]).entries()) {
    assert.ok(value.text.includes(value.query)); assert.equal(value.matchedAt, 5000);
    assert.ok(value.range.start > 0 && value.range.start <= value.matchedAt && value.range.end > value.matchedAt);
    assert.equal(value.text, matches[index]!.text.slice(value.range.start, value.range.end));
    assert.doesNotMatch(value.text, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
    assert.equal(value.nextOffset, value.range.end); assert.equal(value.textTruncated, true);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8000);
});

test('a fresh two-source 16k batch uses the actual 32KiB model receipt budget instead of clipping both pages to 1k', () => {
  const sources = [source(1, 'First source evidence. '.repeat(1000).slice(0, 16000)), source(2, 'Second source evidence. '.repeat(1000).slice(0, 16000))];
  const input = request(sources), canonical = JSON.stringify(input);
  for (const limits of [undefined, { contextLength: 1048576 }]) {
    const fitted = fitTaskContext(input, limits), value = receipt(fitted);
    assert.equal(value.result.sources.length, 2); assert.equal(value.result.sourcesOmitted, 0);
    assert.ok(value.result.sources.reduce((total: number, item: { text: string }) => total + item.text.length, 0) >= 28000);
    const message = fitted.messages.find(message => message.tool_call_id === 'sources')!;
    assert.ok(Buffer.byteLength(JSON.stringify(message)) <= 32 * 1024);
    for (const [index, visible] of value.result.sources.entries()) {
      assert.deepEqual(visible.retained, sources[index]!.retained); assert.equal(visible.hash, sources[index]!.hash);
      assert.equal(visible.text, sources[index]!.text.slice(visible.range.start, visible.range.end));
      assert.equal(visible.nextOffset, visible.range.end); assert.equal(visible.range.total, 16000);
    }
    assert.deepEqual(receipt(fitTaskContext(fitted, limits)), value);
  }
  assert.equal(JSON.stringify(input), canonical);
});

test('smaller generic context projections keep source evidence and continuation handles instead of wiping a prior preview', () => {
  const input = request(Array.from({ length: 6 }, (_, index) => source(index))), original = JSON.stringify(input);
  const first = fitTaskContext(input, { contextLength: 32768, maxOutputTokens: 2048 }, .25, undefined, 1000);
  const visible = receipt(first);
  assert.equal(visible.result.sourcePreview, true); assert.ok(visible.result.sources.length > 0);
  assert.ok(visible.result.sources.some((item: Record<string, any>) => item.text.length > 0 && item.nextOffset > 0));
  const second = fitTaskContext(first, { contextLength: 32768, maxOutputTokens: 2048 }, .25, undefined, 1000);
  assert.deepEqual(receipt(second).result, visible.result);
  const compact = omittedTaskReceipt(visible)!;
  assert.equal(compact.result.sourcePreview, true);
  assert.ok((compact.result.sources as { text: string }[]).some(item => item.text.length > 0));
  assert.deepEqual(omittedTaskReceipt(compact)!.result, compact.result);
  assert.equal(receipt(second).operationId, visible.operationId); assert.equal(JSON.stringify(input), original);
});
