import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSse } from '../apps/server/src/models/sse.ts';
import { modelResponse } from '../apps/server/src/models/connection.ts';

test('a provider that never starts its response releases the connection wait', async () => {
  const transport: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
  });
  await assert.rejects(modelResponse(transport, 'https://fixture.invalid', {}, new AbortController().signal, 20),
    error => error instanceof Error && 'code' in error && error.code === 'connection_timeout');
});

test('an open provider stream that stops sending bytes becomes a recoverable failure and releases its reader', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  const control = new AbortController();
  const pending = readSse(body, control.signal, { idleTimeoutMs: 20 }).next();
  try {
    const result = await Promise.race([pending.then(() => 'returned', error => error), new Promise(resolve => setTimeout(() => resolve('hung'), 100))]);
    assert.notEqual(result, 'hung', 'An idle provider must not leave Ada thinking forever.');
    assert.ok(result instanceof Error && 'code' in result && result.code === 'stream_idle');
    assert.equal(cancelled, true);
    assert.equal(body.locked, false);
  } finally { control.abort(); await pending.catch(() => undefined); }
});

test('active streams preserve framing and owner cancellation wins over idle recovery', async () => {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(encoder.encode('data: ready\n\n')); } });
  const control = new AbortController();
  const frames = readSse(body, control.signal, { idleTimeoutMs: 100 });
  assert.deepEqual(await frames.next(), { value: 'ready', done: false });
  control.abort();
  await assert.rejects(frames.next(), error => error instanceof Error && error.name === 'AbortError');
  assert.equal(body.locked, false);
});
