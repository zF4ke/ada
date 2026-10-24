import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localResponseError } from '../apps/server/src/models/local-error.ts';
import { loadedLocalRuntime } from './fixtures/loaded-local-runtime.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

const loadedLocal = (transport: typeof fetch) => loadedLocalRuntime(transport, 'test');
const engineContextError = { type: 'exceed_context_size_error', message: 'The request (55001 tokens) exceeds the available context size (32768 tokens). PRIVATE_PROVIDER_DETAIL' };

test('local streamed template rejection becomes a private non-retryable request-format failure', async () => {
  const templateError = { type: 'jinja_exception', message: 'Jinja Exception: System message must be at beginning. PRIVATE_PROVIDER_DETAIL' };
  for (const error of [templateError,
    { message: `Engine protocol predict request returned 400: ${JSON.stringify({ error: templateError })}` },
    { message: `Engine protocol predict request returned 400: ${JSON.stringify({ error: { message: templateError.message } })}` }]) {
    const local = loadedLocal(async () => new Response(`data: ${JSON.stringify({ error })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    await assert.rejects(async () => {
      for await (const _event of local.chat({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'test', contextLength: 32768, maxOutputTokens: 2048, images: false },
        { messages: [{ role: 'user', content: 'A test' }] }, new AbortController().signal)) { /* A template rejection cannot produce a result. */ }
    }, error => error instanceof Error && 'code' in error && error.code === 'local_request_format' &&
      'retryable' in error && error.retryable === false && /chat template/.test(error.message) && !error.message.includes('PRIVATE_PROVIDER_DETAIL'));
  }
});

test('local HTTP template rejection is classified without treating arbitrary template mentions as failures', async () => {
  const failure = await localResponseError(400, null, Response.json({ error: { message: 'Jinja Exception: System message must be at beginning. PRIVATE_PROVIDER_DETAIL' } }));
  assert.equal(failure.code, 'local_request_format');
  assert.equal(failure.retryable, false);
  assert.equal(failure.message.includes('PRIVATE_PROVIDER_DETAIL'), false);
  for (const message of ['The system message describes a template. PRIVATE_PROVIDER_DETAIL',
    `Jinja Exception: System message must be at beginning. ${'x'.repeat(20_000)}`]) {
    assert.equal((await localResponseError(400, null, Response.json({ error: { message } }))).code, 'provider_error');
  }
});

test('local SSE engine context rejection is actionable and retains partial output without a result', async () => {
  for (const error of [engineContextError,
    { message: `Engine protocol predict request returned 400: ${JSON.stringify({ error: engineContextError })}` },
    { message: `Engine protocol predict request returned 400: ${JSON.stringify({ error: { type: 'exceed_context_size_error', message: 'PRIVATE_PROVIDER_DETAIL' } })}` },
    { message: engineContextError.message }]) {
    const frames = [{ id: 'partial', choices: [{ index: 0, delta: { content: 'Partial' }, finish_reason: null }] }, { error }];
    const local = loadedLocal(async () => new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
    const events: ModelStreamEvent[] = [];
    await assert.rejects(async () => {
      for await (const event of local.chat({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'test', contextLength: 32768, maxOutputTokens: 2048, images: false },
        { messages: [{ role: 'user', content: 'A test' }] }, new AbortController().signal)) events.push(event);
    }, error => error instanceof Error && 'code' in error && error.code === 'input_limit' && !error.message.includes('PRIVATE_PROVIDER_DETAIL'));
    assert.ok(events.some(event => event.kind === 'text' && event.text === 'Partial'));
    assert.equal(events.some(event => event.kind === 'result'), false);
  }
});

test('OpenRouter stream errors retain generic provider handling for local engine-shaped errors', async () => {
  for (const error of [engineContextError, { type: 'jinja_exception', message: 'Jinja Exception: System message must be at beginning. PRIVATE_PROVIDER_DETAIL' }]) {
    const router = new OpenRouter(async () => new Response(`data: ${JSON.stringify({ error })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    await assert.rejects(async () => {
      for await (const _event of router.chat({ model: 'test', messages: [{ role: 'user', content: 'A test' }], provider: {} }, 'test', new AbortController().signal)) { /* No result. */ }
    }, error => error instanceof Error && 'code' in error && error.code === 'provider_error' && !error.message.includes('PRIVATE_PROVIDER_DETAIL'));
  }
});

test('local context limits use a safe generic failure code without retrying unchanged input', async () => {
  for (const error of [
    engineContextError,
    { type: 'exceed_context_size_error', message: 'PRIVATE_PROVIDER_DETAIL' },
    { code: 'context_length_exceeded', message: 'PRIVATE_PROVIDER_DETAIL' },
    { message: 'Prompt tokens exceed the context limit. PRIVATE_PROVIDER_DETAIL' },
    { message: 'Maximum context length is 8192 tokens, but you requested 12000 tokens. PRIVATE_PROVIDER_DETAIL' },
    { message: 'Trying to keep the first 9000 tokens when context overflows. However, the model is loaded with context length of only 8192. PRIVATE_PROVIDER_DETAIL' },
    { message: 'Cannot truncate prompt with n_keep (9000) >= n_ctx (8192). PRIVATE_PROVIDER_DETAIL' },
  ]) {
    const failure = await localResponseError(400, null, Response.json({ error }));
    assert.equal(failure.code, 'input_limit');
    assert.equal(failure.retryable, false);
    assert.match(failure.message, /larger context/);
    assert.equal(failure.message.includes('PRIVATE_PROVIDER_DETAIL'), false);
  }
});

test('unknown local errors and oversized bodies stay generic and private', async () => {
  for (const body of [JSON.stringify({ error: { message: 'Invalid input or context PRIVATE_PROVIDER_DETAIL' } }),
    '{bad json PRIVATE_PROVIDER_DETAIL', JSON.stringify({ error: { code: 'context_length_exceeded', message: 'x'.repeat(20_000) } })]) {
    const failure = await localResponseError(400, null, new Response(body));
    assert.equal(failure.code, 'provider_error');
    assert.equal(failure.retryable, false);
    assert.equal(failure.message.includes('PRIVATE_PROVIDER_DETAIL'), false);
  }
  assert.equal((await localResponseError(503, null, new Response('PRIVATE_PROVIDER_DETAIL'))).retryable, true);
  assert.equal((await localResponseError(401, null, new Response('PRIVATE_PROVIDER_DETAIL'))).code, 'authentication');
});

test('a stalled local error body cannot hold model failure handling open', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>, cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(value) { controller = value; value.enqueue(new TextEncoder().encode('{"error":')); },
    cancel() { cancelled = true; },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const failure = await Promise.race([localResponseError(400, null, new Response(body)),
      new Promise<'stalled'>(resolve => { timer = setTimeout(() => resolve('stalled'), 3000); })]);
    assert.notEqual(failure, 'stalled');
    assert.ok(typeof failure !== 'string');
    assert.equal(failure.code, 'provider_error');
    assert.equal(cancelled, true);
  } finally { clearTimeout(timer); if (!cancelled) controller.close(); }
});

test('LM Studio structured schema errors identify runtime compatibility without exposing error details', async () => {
  const issue = { code: 'invalid_type', expected: 'object', received: 'undefined', path: [55, 'function', 'parameters', 'properties'], message: 'PRIVATE_PROVIDER_DETAIL' };
  const failure = await localResponseError(400, null, Response.json({ error: JSON.stringify([issue]) }));
  assert.equal(failure.code, 'local_tool_schema');
  assert.equal(failure.retryable, false);
  assert.equal(failure.message.includes('PRIVATE_PROVIDER_DETAIL'), false);
  const unrelated = await localResponseError(400, null, Response.json({ error: JSON.stringify([{ ...issue, path: ['messages', 0, 'content'] }]) }));
  assert.equal(unrelated.code, 'provider_error');
});

test('local transport reads context error evidence before cancelling its response', async () => {
  const local = loadedLocal(async () => Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 }));
  await assert.rejects(async () => {
    for await (const _event of local.chat({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'test', contextLength: 8192, maxOutputTokens: 2048, images: false },
      { messages: [{ role: 'user', content: 'A test' }] }, new AbortController().signal)) { /* The server rejects before streaming. */ }
  }, { code: 'input_limit' });
});
