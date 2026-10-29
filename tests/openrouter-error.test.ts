import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openRouterError, openRouterStreamError } from '../apps/server/src/models/openrouter-error.ts';

test('typed availability failures can retry while missing resources and ambiguous routing failures cannot', async () => {
  for (const [errorType, retryable] of [['provider_unavailable', true], ['provider_overloaded', true], ['not_found', false], ['invalid_request', false], ['unknown', false]] as const) {
    const raw = { code: 404, message: 'private request details', metadata: { error_type: errorType } };
    const error = await openRouterError(Response.json({ error: raw }, { status: 404, headers: { 'retry-after': '3' } }));
    assert.equal(error.code, 'route_unavailable');
    assert.equal(error.retryable, retryable);
    assert.doesNotMatch(error.message, /private request/);
    const streamed = openRouterStreamError(raw);
    assert.equal(streamed?.retryable, retryable);
  }
});

test('OpenRouter classifies tool support, schema and context failures without exposing provider text', async () => {
  for (const [status, message, code] of [
    [404, "No endpoints found that support the provided 'tool_choice' value", 'capability_unavailable'],
    [400, 'The `uniqueItems` JSON Schema keyword is not supported.', 'capability_unavailable'],
    [400, 'Maximum context length exceeded', 'input_limit'],
    [404, 'No allowed providers are available', 'route_unavailable'],
  ] as const) {
    const response = Response.json({ error: { message: 'Provider returned error', metadata: { raw: `${message} private source and key` } } }, { status });
    const error = await openRouterError(response);
    assert.equal(error.code, code); assert.equal(error.retryable, false);
    assert.doesNotMatch(error.message, /private source|key|uniqueItems/);
    assert.equal(response.bodyUsed, true);
  }
});

test('OpenRouter keeps auth, credits and retry guidance distinct and ignores arbitrary error text', async () => {
  for (const [status, code, retryable] of [[401, 'authentication', false], [402, 'credit_exhausted', false], [429, 'rate_limited', true], [503, 'provider_error', true]] as const) {
    const error = await openRouterError(Response.json({ error: { message: 'private credential' } }, { status, headers: { 'retry-after': '2' } }));
    assert.equal(error.code, code); assert.equal(error.retryable, retryable);
    assert.equal(error.retryAfterMs, 2000); assert.doesNotMatch(error.message, /private credential/);
  }
  for (const body of ['not json', JSON.stringify({ error: { message: 'x'.repeat(20_000) } })]) {
    const error = await openRouterError(new Response(body, { status:400 }));
    assert.equal(error.code, 'provider_error'); assert.equal(error.message, 'The model provider returned HTTP 400.');
  }
});

test('OpenRouter uses the same failure categories after HTTP 200 without exposing streamed error text', () => {
  for (const [status, message, code] of [[404, "Unsupported tool_choice value", 'capability_unavailable'],
    [404, 'No allowed providers', 'route_unavailable'], [429, 'private credential', 'rate_limited'],
    [503, 'private source', 'provider_error']] as const) {
    const error = openRouterStreamError({ code:status, message });
    assert.equal(error?.code, code); assert.doesNotMatch(error!.message, /private credential|private source/);
  }
  assert.equal(openRouterStreamError({ code:'bad' }), undefined);
});

test('an unfinished OpenRouter error body is cancelled instead of blocking failure recovery', async () => {
  let cancelled = false;
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel() { cancelled = true; } });
  const error = await openRouterError(new Response(body, { status:400 }));
  assert.equal(error.code, 'provider_error'); assert.equal(cancelled, true);
});

test('free-model privacy blocks and the daily free limit explain the fix and do not retry', async () => {
  const policy = await openRouterError(Response.json({ error: { code: 404, message: 'No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy' } }, { status: 404 }));
  assert.equal(policy.code, 'route_unavailable'); assert.equal(policy.retryable, false); assert.match(policy.message, /openrouter\.ai\/settings\/privacy/);
  const daily = await openRouterError(Response.json({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day' } }, { status: 429 }));
  assert.equal(daily.code, 'rate_limited'); assert.equal(daily.retryable, false); assert.match(daily.message, /resets tomorrow/);
  const minute = await openRouterError(Response.json({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-min.' } }, { status: 429, headers: { 'retry-after': '20' } }));
  assert.equal(minute.retryable, true, 'A per-minute limit still retries after its delay');
});
