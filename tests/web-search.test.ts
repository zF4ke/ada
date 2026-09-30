import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WebSearch, SearchError } from '../apps/server/src/work/web-search.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';

const secret = 'fixture-secret-search-key', signal = new AbortController().signal;
test('search redacts decoded strings using the key captured before concurrent rotation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada search rotation '));
  try {
    const credentials = new ModelCredentials(directory, secret, 'serper');
    let finish!: (response: Response) => void, sent!: () => void;
    const started = new Promise<void>(resolve => { sent = resolve; });
    const search = new WebSearch(directory, async (_url, request) => {
      const key = new Headers(request?.headers).get('X-API-KEY');
      if (key !== secret) return Response.json({ organic: [] });
      sent(); return new Promise<Response>(resolve => { finish = resolve; });
    }, credentials);
    const pending = search.search('query', 1, signal);
    await started; await credentials.set('new-search-key'); await search.search('second', 1, signal);
    const escaped = JSON.stringify({ organic: [{ title: secret, link: 'https://example.invalid', snippet: secret }] }).replaceAll(secret, '\\u0066ixture-secret-search-key');
    finish(new Response(escaped));
    const result = await pending;
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.equal(result.results[0]!.title, '[redacted]'); assert.equal(result.results[0]!.snippet, '[redacted]');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('web search returns bounded leads and credits while keeping credentials out of results and failures', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada search '));
  try {
    const credentials = new ModelCredentials(directory, secret, 'serper');
    const search = new WebSearch(directory, async (url, request) => {
      assert.equal(url, 'https://google.serper.dev/search'); assert.equal(new Headers(request?.headers).get('X-API-KEY'), secret);
      assert.deepEqual(JSON.parse(String(request?.body)), { q: 'query', num: 1 });
      assert.equal(request?.redirect, 'error');
      return Response.json({ organic: [{ title: `Title ${secret}`, link: 'https://example.invalid/page', snippet: 'Lead only' }, { title: 'Second', link: 'https://example.invalid/2' }], credits: 1 });
    }, credentials);
    const result = await search.search(' query ', 1, signal);
    assert.equal(result.results.length, 1); assert.equal(result.credits, 1); assert.equal(result.evidence, 'search leads');
    assert.equal(JSON.stringify(result).includes(secret), false); assert.match(result.results[0]!.title, /redacted/);
    assert.ok(Number.isFinite(Date.parse(result.retrievedAt))); assert.equal(result.cost, null);
    await credentials.set('persisted-search-key');
    assert.equal((await search.state()).configured, true);
    assert.equal((await readFile(join(directory, 'serper.key.dpapi'))).includes(Buffer.from('persisted-search-key')), false);
    for (const [status, code] of [[401, 'authentication'], [403, 'authentication'], [402, 'quota'], [429, 'rate_limit'], [500, 'transport']] as const) {
      const provider = new WebSearch(directory, async () => new Response(secret, { status }), credentials);
      await assert.rejects(provider.search('query', 1, signal), error => error instanceof SearchError && error.code === code && !error.message.includes(secret));
    }
    const failure = new WebSearch(directory, async () => { throw new Error(secret); }, credentials);
    await assert.rejects(failure.search('query', 1, signal), error => error instanceof SearchError && error.code === 'transport' && !error.message.includes(secret));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('web search distinguishes empty results, malformed data, missing credentials and cancellation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada search '));
  try {
    const credentials = new ModelCredentials(directory, secret, 'serper');
    const empty = new WebSearch(directory, async () => Response.json({ organic: [] }), credentials);
    assert.deepEqual((await empty.search('query', 10, signal)).results, []);
    for (const payload of [{}, { organic: 'bad' }, { organic: [{ title: 'Unsafe', link: 'file:///C:/owner.txt' }] }, { organic: [{ title: 'No URL' }] }]) {
      await assert.rejects(new WebSearch(directory, async () => Response.json(payload), credentials).search('query', 1, signal), error => error instanceof SearchError && error.code === 'invalid_response');
    }
    await assert.rejects(new WebSearch(directory, async () => new Response('broken JSON'), credentials).search('query', 1, signal), /unreadable/);
    await assert.rejects(new WebSearch(directory, async () => { throw new Error('must not send'); }, new ModelCredentials(directory, '', 'serper')).search('query', 1, signal), error => error instanceof SearchError && error.code === 'not_configured');
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(empty.search('query', 1, cancelled.signal), error => error instanceof SearchError && error.code === 'cancelled');
    const ongoing = new AbortController();
    const provider = new WebSearch(directory, async (_url, input) => new Promise((_resolve, reject) => input?.signal?.addEventListener('abort', () => reject(new Error(secret)), { once: true })), credentials);
    const request = provider.search('query', 1, ongoing.signal); setTimeout(() => ongoing.abort(), 20);
    await assert.rejects(request, error => error instanceof SearchError && error.code === 'cancelled');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
