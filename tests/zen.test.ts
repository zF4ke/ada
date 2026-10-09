import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Zen, zenInput } from '../apps/server/src/models/zen.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { ModelError, ToolProposalError } from '../apps/server/src/models/json.ts';
import { parseModelRequest, type ChatMessage } from '../apps/server/src/models/request.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

const model = 'muse-spark-1.3-contributor-free';
const tool = { type: 'function' as const, function: { name: 'read_note', description: 'Read one note', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } } };
const message = (content = 'Café 日本語') => ({ id: 'msg-one', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: content, annotations: [] }] });
const call = (id: string, args = '{"id":"note"}') => ({ id: `item-${id}`, type: 'function_call', call_id: id, name: 'read_note', arguments: args, status: 'completed' });
const terminal = (output: unknown[] = [message()], incomplete = false) => ({ type: incomplete ? 'response.incomplete' : 'response.completed', response: { id: 'resp-one', status: incomplete ? 'incomplete' : 'completed', output, usage: { input_tokens: 20, output_tokens: 8, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 3 } }, ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}) } });
const request = (messages: ChatMessage[] = [{ role: 'user', content: 'Read my note' }]) => ({ model, messages, tools: [tool], attemptId: randomUUID(), sessionId: 'task-fixture' });
function stream(events: unknown[], keepOpen = false) {
  const bytes = new TextEncoder().encode(events.map(value => `event: ${String((value as { type: string }).type)}\r\ndata: ${JSON.stringify(value)}\r\n\r\n`).join(''));
  let offset = 0;
  return new Response(new ReadableStream<Uint8Array>({ pull(controller) { if (offset < bytes.length) controller.enqueue(bytes.slice(offset, ++offset)); else if (!keepOpen) controller.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
async function collect(adapter: Zen, input = request(), signal = new AbortController().signal) {
  const events: ModelStreamEvent[] = [];
  for await (const event of adapter.chat(input, 'fixture-key', signal)) events.push(event);
  return events;
}
const result = (events: ModelStreamEvent[]) => {
  const event = events.find(event => event.kind === 'result');
  assert.ok(event?.kind === 'result'); return event;
};

test('Zen connection failures remain retryable after a dropped request', async () => {
  const adapter = new Zen(async () => { throw new TypeError('fixture disconnect'); });
  await assert.rejects(() => collect(adapter), error => error instanceof ModelError && error.code === 'connection_lost' && error.retryable);
});

test('Zen releases a silent response-header wait with the shared recoverable deadline', async () => {
  let aborted = false;
  const transport: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => { aborted = true; reject(new Error('Fixture connection aborted')); }, { once: true });
  });
  const controller = new AbortController();
  const pending = collect(new Zen(transport, 1500, 20), request(), controller.signal);
  const escape = setTimeout(() => controller.abort(), 500);
  try {
    await assert.rejects(pending, error => error instanceof ModelError && error.code === 'connection_timeout' && error.retryable);
    assert.equal(aborted, true);
    assert.equal(controller.signal.aborted, false, 'The connection deadline must not depend on owner cancellation.');
  } finally { clearTimeout(escape); controller.abort(); await pending.catch(() => undefined); }
});

test('Zen replays native reasoning and interleaved tool calls, retaining exact USD accounting', async () => {
  const reasoning = { id: 'reason-one', type: 'reasoning', summary: [], encrypted_content: 'opaque-native-state' };
  const first = call('first'), second = call('second', '{"id":"other"}');
  const output = [reasoning, first, second];
  const events = await collect(new Zen(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.equal(body.store, false); assert.equal(body.stream, true);
    assert.equal(body.tools[0].name, tool.function.name); assert.equal(body.tools[0].function, undefined);
    assert.equal(new Headers(options?.headers).get('x-opencode-client'), 'ada');
    return stream([
      { type: 'response.created', response: { id: 'resp-one', status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: reasoning },
      ...[first, second].map((item, index) => ({ type: 'response.output_item.added', output_index: index + 1, item: { ...item, status: 'in_progress', arguments: '' } })),
      { type: 'response.function_call_arguments.delta', output_index: 2, item_id: second.id, delta: '{"id":' },
      { type: 'response.function_call_arguments.delta', output_index: 1, item_id: first.id, delta: first.arguments },
      { type: 'response.function_call_arguments.delta', output_index: 2, item_id: second.id, delta: '"other"}' },
      ...output.map((item, index) => ({ type: 'response.output_item.done', output_index: index, item })),
      terminal(output), terminal(output), { type: 'ping', cost: '0.00000001' },
    ]);
  }));
  assert.equal(events.filter(event => event.kind === 'result').length, 1);
  assert.deepEqual(result(events).tools, [{ id: 'first', name: 'read_note', arguments: { id: 'note' } }, { id: 'second', name: 'read_note', arguments: { id: 'other' } }]);
  const accounting = events.filter(event => event.kind === 'usage');
  assert.deepEqual(accounting[0]?.usage.native, terminal().response.usage);
  assert.equal(accounting[1]?.usage.costDecimal, '0.00000001'); assert.equal(accounting[1]?.usage.cost, 0.00000001);
  const continuation = parseModelRequest({ id: randomUUID(), model, messages: [result(events).continuation] }).messages[0]!;
  const messages: ChatMessage[] = [{ role: 'user', content: 'Read my note' }, continuation, { role: 'tool', tool_call_id: 'first', content: 'Note one' }, { role: 'tool', tool_call_id: 'second', content: 'Note two' }];
  assert.deepEqual(zenInput({ model, messages }).slice(1), [...output, { type: 'function_call_output', call_id: 'first', output: 'Note one' }, { type: 'function_call_output', call_id: 'second', output: 'Note two' }]);
  assert.throws(() => zenInput({ model: 'another-model', messages }), /Rebuild context/);
  assert.throws(() => zenInput({ model, messages: messages.slice(0, -1) }), /every pending/);
  let fetched = false;
  const router = new OpenRouter(async () => { fetched = true; return new Response(); });
  await assert.rejects(async () => { for await (const _ of router.chat({ model: 'other', messages, provider: {} }, 'fixture-key', new AbortController().signal)) { /* no events */ } }, /Rebuild context/);
  assert.equal(fetched, false);
});

test('Zen handles fragmented UTF-8 text and bounded accounting without treating missing cost as zero', async () => {
  const item = message();
  const events = await collect(new Zen(async () => stream([
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: 'Café ' },
    { type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: '日本語' },
    { type: 'response.output_item.done', output_index: 0, item }, terminal(),
  ], true), 15));
  assert.equal(events.filter(event => event.kind === 'text').map(event => event.text).join(''), 'Café 日本語');
  assert.equal(result(events).status, 'complete');
  assert.ok(events.filter(event => event.kind === 'usage').every(event => event.usage.cost === null));
  const zero = await collect(new Zen(async () => stream([terminal(), { type: 'ping', cost: '0' }])));
  assert.equal(zero.filter(event => event.kind === 'usage').at(-1)?.usage.cost, 0);
});

test('Zen never proposes tools from incomplete, refused or invalid output', async () => {
  const limited = result(await collect(new Zen(async () => stream([terminal([call('one', '{"id":')], true)]))));
  assert.equal(limited.status, 'limited'); assert.deepEqual(limited.tools, []);
  const refusal = { ...message(), content: [{ type: 'refusal', refusal: 'Cannot do that' }] };
  const refused = result(await collect(new Zen(async () => stream([terminal([refusal, call('one')])]))));
  assert.equal(refused.status, 'refused'); assert.deepEqual(refused.tools, []);
  for (const output of [[call('one', '{"id":')], [call('one', '{"id":5}')], [call('one'), { ...call('one'), id: 'different' }], [{ ...call('one'), name: 'unlisted_tool' }], [{ id: 'builtin', type: 'web_search_call' }]]) {
    await assert.rejects(() => collect(new Zen(async () => stream([terminal(output)]))));
  }
});

test('Zen returns schema diagnostics so task retries can correct the rejected proposal', async () => {
  await assert.rejects(() => collect(new Zen(async () => stream([terminal([call('one', '{"id":5}')])]))),
    (error: unknown) => error instanceof ToolProposalError && error.toolFailure.tool === 'read_note' && error.toolFailure.issues.some(issue => issue.path === '/id'));
});

test('Zen retains complete rejected native calls with opaque reasoning and their original identities', async () => {
  const reasoning = { id: 'reason-one', type: 'reasoning', summary: [], encrypted_content: 'opaque-fixture' };
  const rejected = call('one', '{"id":5}');
  await assert.rejects(() => collect(new Zen(async () => stream([terminal([reasoning, rejected])]))), error => {
    assert.ok(error instanceof ToolProposalError);
    const continuation = error.rejectedContinuation as { native: { output: unknown[] } } | undefined;
    assert.deepEqual(continuation?.native.output, [reasoning, rejected]);
    return true;
  });
});

test('Zen never replays rejected calls with duplicate native identities', async () => {
  await assert.rejects(() => collect(new Zen(async () => stream([terminal([call('one'), { ...call('one'), id: 'other-item' }])]))), error => {
    assert.ok(error instanceof ModelError);
    assert.ok(!(error instanceof ToolProposalError) || !error.rejectedContinuation);
    return true;
  });
});

test('Zen rejects EOF, post-terminal errors, identity changes and unfinished output before publishing a result', async () => {
  for (const events of [[], [{ type: 'response.created', response: { id: 'unfinished' } }], [terminal(), { type: 'error', error: { message: 'secret' } }], [terminal(), terminal([message('changed')])], [{ type: 'response.created', response: { id: 'different' } }, terminal()], [terminal([{ ...message(), status: 'incomplete' }])], [{ type: 'response.output_item.added', output_index: 0, item: call('first') }, terminal([{ ...call('first'), call_id: 'changed', name: 'other' }])]]) {
    const observed: ModelStreamEvent[] = [];
    await assert.rejects(async () => { for await (const event of new Zen(async () => stream(events)).chat(request(), 'fixture-key', new AbortController().signal)) observed.push(event); });
    assert.equal(observed.some(event => event.kind === 'result'), false);
  }
});

test('invalid or contradictory accounting preserves the answer and reports unknown cost', async () => {
  for (const pings of [[{ type: 'ping', cost: 'unknown' }], [{ type: 'ping', cost: '0' }, { type: 'ping', cost: '1' }]]) {
    const events = await collect(new Zen(async () => stream([terminal(), ...pings])));
    assert.equal(result(events).status, 'complete');
    const usage = events.filter(event => event.kind === 'usage').at(-1)!.usage;
    assert.equal(usage.cost, null); assert.ok(usage.accountingError);
  }
});

test('completed calls cannot be reopened and incomplete calls explicitly require context reconstruction', async () => {
  const item = call('one');
  await assert.rejects(() => collect(new Zen(async () => stream([
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.function_call_arguments.delta', output_index: 0, item_id: item.id, delta: '{"id":"other"}' },
    terminal([{ ...item, arguments: '{"id":"other"}' }]),
  ]))), /reopened/);
  const incomplete = result(await collect(new Zen(async () => stream([terminal([call('one', '{')], true)]))));
  const messages = parseModelRequest({ id: randomUUID(), model, messages: [incomplete.continuation, { role: 'user', content: 'Continue' }] }).messages;
  assert.throws(() => zenInput({ model, messages }), /Rebuild context from retained evidence/);
});

test('Zen reports structured eligibility and rate errors without reflecting provider error messages', async () => {
  for (const [status, code] of [[401, 'authentication'], [403, 'eligibility'], [429, 'rate_limited']] as const) {
    await assert.rejects(() => collect(new Zen(async () => Response.json({ error: { type: 'FreeUsageLimitError', message: 'SECRET' } }, { status, headers: { 'retry-after': '2' } }))), (error: { code?: string; message?: string; retryAfterMs?: number }) => {
      assert.equal(error.code, code); assert.equal(error.retryAfterMs, 2000); assert.match(error.message!, /FreeUsageLimitError/); assert.doesNotMatch(error.message!, /SECRET/); return true;
    });
  }
});

test('Zen explains the inside-OpenCode free-tier restriction without retrying or exposing provider text', async () => {
  let calls = 0;
  await assert.rejects(() => collect(new Zen(async () => {
    calls++;
    return Response.json({ error: { type: 'FreeTierError', message: 'SECRET reflected request' } }, { status: 403 });
  })), (error: { code?: string; message?: string; retryable?: boolean }) => {
    assert.equal(error.code, 'eligibility');
    assert.equal(error.message, 'Zen refused the free model: the free tier only works from inside OpenCode itself. Replays with copied headers, anonymous access or this key are refused the same way. Use the paid OpenRouter contributor route or run the request through the installed opencode client.');
    assert.equal(error.retryable, false);
    return true;
  });
  assert.equal(calls, 1);
});

test('Zen reports insufficient account funds without retrying', async () => {
  await assert.rejects(() => collect(new Zen(async () =>
    Response.json({ error: { type: 'server_error', message: 'Upstream request failed: Insufficient account funds' } }, { status: 402 }))), (error: { code?: string; message?: string; retryable?: boolean }) => {
    assert.equal(error.code, 'eligibility');
    assert.equal(error.message, 'Zen reports insufficient account funds for this paid model.');
    assert.equal(error.retryable, false);
    return true;
  });
});

test('owner cancellation during accounting keeps the stream cancelled', async () => {
  const controller = new AbortController();
  const adapter = new Zen(async () => stream([terminal()], true));
  await assert.rejects(async () => {
    for await (const event of adapter.chat(request(), 'fixture-key', controller.signal)) if (event.kind === 'usage') controller.abort();
  }, { name: 'AbortError' });
});

test('observed cost survives cancellation or invalid tool completion', async () => {
  const controller = new AbortController(), observed: ModelStreamEvent[] = [];
  await assert.rejects(async () => {
    for await (const event of new Zen(async () => stream([terminal(), { type: 'ping', cost: '0' }], true)).chat(request(), 'fixture-key', controller.signal)) {
      observed.push(event); if (event.kind === 'usage' && event.usage.cost === 0) controller.abort();
    }
  }, { name: 'AbortError' });
  assert.equal(observed.filter(event => event.kind === 'usage').at(-1)?.usage.cost, 0);
  assert.equal(observed.filter(event => event.kind === 'text').map(event => event.text).join(''), 'Café 日本語');
  assert.equal(observed.some(event => event.kind === 'result'), false);
  const invalid: ModelStreamEvent[] = [];
  await assert.rejects(async () => {
    for await (const event of new Zen(async () => stream([terminal([call('one', '{')]), { type: 'ping', cost: '0.0001' }])).chat(request(), 'fixture-key', new AbortController().signal)) invalid.push(event);
  });
  assert.equal(invalid.filter(event => event.kind === 'usage').at(-1)?.usage.costDecimal, '0.0001');
});
