import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { OpenRouter, type ModelStreamEvent } from '../apps/server/src/models/openrouter.ts';
import { ModelCatalog, parsePrice } from '../apps/server/src/models/catalog.ts';
import { defaultConfiguration, ModelService, validateConfiguration } from '../apps/server/src/models/service.ts';
import { modelChoices, defaultFreeRoute } from '../packages/protocol/src/models.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { ModelError, ToolProposalError } from '../apps/server/src/models/json.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('Codex subscription configuration cannot be disguised as a free or paid API route', () => {
  const configuration = { ...defaultConfiguration(), selected: 'codex/gpt-6-astra', routes: [{ model: 'codex/gpt-6-astra', providers: ['codex'], charging: 'subscription' }] };
  assert.equal(validateConfiguration(configuration).routes[0]!.charging, 'subscription');
  for (const charging of ['free', 'paid']) assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], charging }] }));
  assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], providers: ['openai'] }] }));
});
test('Codex reasoning is stored per model and rejects unsupported levels', () => {
  const configuration = { ...defaultConfiguration(), selected: 'codex/gpt-6-luna', routes: [{ model: 'codex/gpt-6-luna', providers: ['codex'], charging: 'subscription', effort: 'max' }] };
  assert.equal(validateConfiguration(configuration).routes[0]!.effort, 'max');
  assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], effort: 'ultra' }] }));
  assert.throws(() => validateConfiguration({ ...defaultConfiguration(), routes: [{ ...defaultConfiguration().routes[0], effort: 'high' }] }));
});

function stream(events: unknown[], terminate = true, newline = '\r\n') {
  const bytes = new TextEncoder().encode(': keepalive' + newline.repeat(2) + events.map(event => `data: ${JSON.stringify(event)}${newline.repeat(2)}`).join('') + (terminate ? 'data: [DONE]' + newline.repeat(2) : ''));
  let index = 0;
  return new Response(new ReadableStream({ pull(controller) { if (index === bytes.length) controller.close(); else controller.enqueue(bytes.slice(index, ++index)); } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
const frame = (delta: unknown, finish: string | null = null) => ({ id: 'gen-one', choices: [{ index: 0, delta, finish_reason: finish }] });
async function collect(adapter: OpenRouter, tools?: Parameters<OpenRouter['chat']>[0]['tools']) {
  const result: ModelStreamEvent[] = [];
  for await (const event of adapter.chat({ model: modelChoices[0].id, messages: [{ role: 'user', content: 'A test' }], provider: {}, tools }, 'fixture-key', new AbortController().signal)) result.push(event);
  return result;
}
test('fragmented UTF-8, comments, repeated finish and accounting frames retain one response', async () => {
  const usage = { prompt_tokens: 10, completion_tokens: 3, cost: .001 };
  const adapter = new OpenRouter(async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    assert.equal(request.tools, undefined); assert.equal(request.tool_choice, undefined);
    assert.equal(request.plugins, undefined); assert.equal(request.service_tier, undefined);
    return stream([frame({ content: 'Café 日本語' }), frame({}, 'stop'), { ...frame({}, 'stop'), usage }, { choices: [], usage }]);
  });
  const result = await collect(adapter);
  assert.equal(result.filter(event => event.kind === 'result').length, 1);
  assert.equal(result.find(event => event.kind === 'text')?.text, 'Café 日本語');
  const observations = result.filter(event => event.kind === 'usage');
  assert.equal(observations.at(-1)?.usage.cost, .001);
  assert.equal(observations.at(-1)?.usage.inputScope, 'request', 'Chat usage counts this request, so the context wheel can use reported tokens.');
  assert.equal(result.at(-1)?.kind, 'result');
});
test('HTTP 200 errors, abrupt EOF and output limits do not become successful complete output', async () => {
  await assert.rejects(() => collect(new OpenRouter(async () => stream([frame({ content: 'Partial' }), { error: { code: 503, message: 'secret request data must not escape' } }]))), /interrupted/);
  await assert.rejects(() => collect(new OpenRouter(async () => stream([frame({ content: 'Partial' }), frame({}, 'stop')], false))), /before completion/);
  const limited = await collect(new OpenRouter(async () => stream([frame({ content: 'Partial' }), frame({}, 'length')])));
  const limitedResult = limited.at(-1);
  assert.equal(limitedResult?.kind === 'result' && limitedResult.status, 'limited');
  const refused = await collect(new OpenRouter(async () => stream([frame({ refusal: 'Cannot comply' }), frame({}, 'stop')])));
  const refusedResult = refused.at(-1);
  assert.equal(refusedResult?.kind === 'result' && refusedResult.status, 'refused');
});
test('all SSE line endings preserve the complete terminal frame, including a final CR at EOF', async () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const events = await collect(new OpenRouter(async () => stream([frame({ content: 'Complete' }), frame({}, 'stop')], true, newline)));
    assert.equal(events.at(-1)?.kind, 'result');
  }
});
test('tool arguments are assembled and schema checked without running any tools', async () => {
  const tools = [{ type: 'function' as const, function: { name: 'read_note', description: 'Read a note', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } } }];
  const adapter = new OpenRouter(async () => stream([
    frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name: 'read_note', arguments: '{"id":' } }] }),
    frame({ tool_calls: [{ index: 0, function: { arguments: '"note-one"}' } }] }), frame({}, 'tool_calls'),
  ]));
  const result = (await collect(adapter, tools)).at(-1);
  assert.equal(result?.kind, 'result');
  if (result?.kind === 'result') assert.deepEqual(result.tools, [{ id: 'call-one', name: 'read_note', arguments: { id: 'note-one' } }]);
  for (const args of ['{"id":', '{"id":123}', '{"id":"valid","extra":true}']) {
    await assert.rejects(() => collect(new OpenRouter(async () => stream([frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name: 'read_note', arguments: args } }] }), frame({}, 'tool_calls')])), tools));
  }
});
test('OpenRouter omits provider-unsupported uniqueness keywords while enforcing the original contract', async () => {
  const tools = [{ type: 'function' as const, function: { name: 'choose', description: 'Choose distinct IDs', parameters: {
    type: 'object', properties: { ids: { type: 'array', uniqueItems: true, items: { type: 'string' } },
      uniqueItems: { type: 'boolean' } }, required: ['ids'], additionalProperties: false,
  } } }];
  for (const ids of [['one', 'two'], ['one', 'one']]) {
    const adapter = new OpenRouter(async (_url, options) => {
      const sent = JSON.parse(String(options?.body)).tools[0].function.parameters;
      assert.equal(sent.properties.ids.uniqueItems, undefined, 'Liquid rejects this keyword before inference');
      assert.deepEqual(sent.properties.uniqueItems, { type: 'boolean' }, 'A property named uniqueItems remains intact');
      return stream([frame({ tool_calls: [{ index: 0, id: 'choice', function: { name: 'choose', arguments: JSON.stringify({ ids }) } }] }), frame({}, 'tool_calls')]);
    });
    if (ids[0] === ids[1]) await assert.rejects(() => collect(adapter, tools), /tool/i);
    else assert.equal((await collect(adapter, tools)).at(-1)?.kind, 'result');
  }
  assert.equal(tools[0]!.function.parameters.properties.ids.uniqueItems, true);
});

test('OpenRouter uses native automatic tool selection while preserving Ada required-tool intent', async () => {
  const tool = { type: 'function' as const, function: { name: 'interpret_input', description: 'Commit interpretation', parameters: { type: 'object' } } };
  const request = parseModelRequest({ id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Fixture' }], tools: [tool], toolChoice: 'required' });
  let sent: Record<string, unknown> = {};
  const adapter = new OpenRouter(async (_url, options) => {
    sent = JSON.parse(String(options?.body));
    return stream([frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name: 'interpret_input', arguments: '{}' } }] }), frame({}, 'tool_calls')]);
  });
  const events: ModelStreamEvent[] = [];
  for await (const event of adapter.chat({ model: request.model, messages: request.messages, tools: request.tools, toolChoice: request.toolChoice, provider: {} }, 'fixture-key', new AbortController().signal)) events.push(event);
  assert.equal(events.at(-1)?.kind, 'result');
  assert.equal(sent.tool_choice, undefined);
  assert.equal(sent.toolChoice, undefined);
  assert.equal(request.toolChoice, 'required');
  assert.throws(() => parseModelRequest({ id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Fixture' }], toolChoice: 'required' }));
});
test('invalid tool diagnostics identify the failing schema path without exposing argument values', async () => {
  const tools = [{ type: 'function' as const, function: { name: 'read_note', description: 'Read a note', parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'], additionalProperties: false } } }];
  const adapter = new OpenRouter(async () => stream([frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name: 'read_note', arguments: '{"id":"private fixture text"}' } }] }), frame({}, 'tool_calls')]));
  await assert.rejects(() => collect(adapter, tools), error => {
    assert.ok(error instanceof ModelError);
    assert.equal(error.code, 'invalid_tool');
    assert.ok('toolFailure' in error, 'Retain structured schema diagnostics for correction.');
    const detail = JSON.stringify(error.toolFailure);
    assert.match(detail, /\/id/); assert.match(detail, /type/);
    assert.ok(!detail.includes('private fixture text'));
    return true;
  });
});

test('complete rejected native proposals preserve call identity and opaque reasoning for correction', async () => {
  const tools = [{ type: 'function' as const, function: { name: 'read_note', description: 'Read a note', parameters: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'], additionalProperties: false } } }];
  const reasoning = { type: 'reasoning.encrypted', data: 'opaque-fixture', index: 0 };
  const adapter = new OpenRouter(async () => stream([frame({ reasoning_details: [reasoning], tool_calls: [{ index: 0, id: 'call-one', function: { name: 'read_note', arguments: '{"id":"fixture"}' } }] }), frame({}, 'tool_calls')]));
  await assert.rejects(() => collect(adapter, tools), error => {
    assert.ok(error instanceof ToolProposalError);
    assert.ok('rejectedContinuation' in error);
    const continuation = error.rejectedContinuation as { tool_calls: { id: string; function: { name: string; arguments: string } }[]; reasoning_details: unknown[] };
    assert.equal(continuation.tool_calls[0]?.id, 'call-one');
    assert.equal(continuation.tool_calls[0]?.function.arguments, '{"id":"fixture"}');
    assert.deepEqual(continuation.reasoning_details, [reasoning]);
    return true;
  });
});

test('invalid native function names remain rejected with bounded name diagnostics and no replay', async () => {
  const name = 'unavailable_tool'.repeat(20);
  const adapter = new OpenRouter(async () => stream([frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name, arguments: '{"secret":"private fixture"}' } }] }), frame({}, 'tool_calls')]));
  await assert.rejects(() => collect(adapter, [{ type: 'function', function: { name: 'available', description: 'Fixture', parameters: { type: 'object' } } }]), error => {
    assert.ok(error instanceof ToolProposalError);
    assert.ok(error.toolFailure.issues.some(issue => issue.path === '/name' && issue.message.includes(name.slice(0, 100))));
    assert.ok(error.toolFailure.issues.every(issue => issue.message.length <= 160));
    assert.ok(!JSON.stringify(error.toolFailure).includes('private fixture'));
    assert.ok(!('rejectedContinuation' in error) || !error.rejectedContinuation);
    return true;
  });
});

test('a refusal with malformed tools remains a refusal and cannot enter automatic correction', async () => {
  const events = await collect(new OpenRouter(async () => stream([frame({ refusal: 'Declined.', tool_calls: [{ index: 0, id: 'call-one', function: { name: 'unknown', arguments: 'bad json' } }] }), frame({}, 'tool_calls')])));
  const result = events.at(-1);
  assert.ok(result?.kind === 'result'); assert.equal(result.status, 'refused'); assert.deepEqual(result.tools, []);
});

test('saved direct Zen routes migrate to the CLI free route', () => {
  const configuration = { ...defaultConfiguration(), selected: 'muse-spark-1.3-contributor-free',
    routes: [{ model: 'muse-spark-1.3-contributor-free', providers: ['zen'], charging: 'free' }] };
  const migrated = validateConfiguration(configuration);
  assert.equal(migrated.selected, 'opencode/muse-spark-1.3-contributor-free');
  assert.deepEqual(migrated.routes, [{ model: 'opencode/muse-spark-1.3-contributor-free', providers: ['opencodecli'], charging: 'free' }]);
});
test('embeddings are reordered by index, bound to a generation, and reject invalid vectors', async () => {
  const request = { model: 'openai/text-embedding-3-small', input: ['a', 'b'], dimensions: 2, generation: 'index-v1', provider: {} };
  const rows = [{ index: 1, embedding: [3, 4] }, { index: 0, embedding: [1, 2] }];
  const adapter = new OpenRouter(async () => Response.json({ model: request.model, data: rows }));
  const result = await adapter.embed(request, 'fixture-key', new AbortController().signal);
  assert.deepEqual(result.vectors, [[1, 2], [3, 4]]); assert.equal(result.generation, 'index-v1'); assert.equal(result.usage.cost, null);
  for (const data of [[rows[0], rows[0]], [{ index: 0, embedding: [1] }, rows[1]], [{ index: 4, embedding: [1, 2] }, rows[1]]]) {
    await assert.rejects(() => new OpenRouter(async () => Response.json({ model: request.model, data })).embed(request, 'fixture-key', new AbortController().signal));
  }
});
test('embedding responses accept OpenRouter provider-normalized model names', async () => {
  const request = { model: 'openai/text-embedding-3-small', input: ['a'], dimensions: 2, generation: 'index-v1', provider: {} };
  const adapter = new OpenRouter(async () => Response.json({ model: 'text-embedding-3-small', data: [{ index: 0, embedding: [1, 2] }] }));
  assert.deepEqual((await adapter.embed(request, 'fixture-key', new AbortController().signal)).vectors, [[1, 2]]);
  const wrong = new OpenRouter(async () => Response.json({ model: 'different-embedding-model', data: [{ index: 0, embedding: [1, 2] }] }));
  await assert.rejects(() => wrong.embed(request, 'fixture-key', new AbortController().signal), /did not match/);
});
test('a short embedding batch retries per item and names the failing input', async () => {
  const request = { model: 'openai/text-embedding-3-small', input: ['a', 'b'], dimensions: 2, generation: 'index-v1', provider: {} };
  const calls: string[][] = [];
  const adapter = new OpenRouter(async (_url, init) => {
    const input = (JSON.parse(String(init?.body)) as { input: string[] }).input;
    calls.push(input);
    const rows = input.length > 1 ? [{ index: 0, embedding: [1, 2] }] : input[0] === 'a' ? [{ index: 0, embedding: [1, 2] }] : [{ index: 0, embedding: [3, 4] }];
    return Response.json({ model: request.model, data: rows });
  });
  const result = await adapter.embed(request, 'fixture-key', new AbortController().signal);
  assert.deepEqual(result.vectors, [[1, 2], [3, 4]]);
  assert.deepEqual(calls, [['a', 'b'], ['a'], ['b']]);
  const failing = new OpenRouter(async () => Response.json({ model: request.model, data: [] }));
  await assert.rejects(() => failing.embed(request, 'fixture-key', new AbortController().signal), /item 0 failed/);
});
test('embedding fallback accounts for every request and malformed vectors are not retried', async () => {
  const request = { model: 'openai/text-embedding-3-small', input: ['a', 'b'], dimensions: 2, generation: 'index-v1', provider: {} };
  let calls = 0;
  const short = new OpenRouter(async () => {
    calls++;
    return Response.json({ model: request.model, data: calls === 1 ? [{ index: 0, embedding: [1, 2] }] : [{ index: 0, embedding: [3, 4] }],
      usage: { prompt_tokens: 2, completion_tokens: 0, cost: 0.01 } });
  });
  const recovered = await short.embed(request, 'fixture-key', new AbortController().signal);
  assert.equal(calls, 3);
  assert.equal(recovered.usage.cost, 0.03);
  assert.equal(recovered.usage.inputTokens, 6);
  calls = 0;
  const malformed = new OpenRouter(async () => { calls++; return Response.json({ model: request.model, data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [3, 4] }] }); });
  await assert.rejects(() => malformed.embed(request, 'fixture-key', new AbortController().signal), /dimensions or indices/);
  assert.equal(calls, 1);
});
test('free admission enforces zero prices and rejects repricing, malformed prices and stale metadata', async () => {
  let price = '0', offline = false;
  const catalog = new ModelCatalog(async url => {
    if (offline) return new Response('', { status: 503 });
    if (String(url).endsWith('/models')) return Response.json({ data: modelChoices.map(choice => ({ id: choice.id, architecture: { input_modalities: ['text'] }, pricing: { prompt: price, completion: '0' }, supported_parameters: ['tools', 'tool_choice'] })) });
    return Response.json({ data: { endpoints: [{ tag: 'fixture-provider', pricing: { prompt: price, completion: '0' }, supported_parameters: ['tools'] }] } });
  });
  const configuration = defaultConfiguration();
  const provider = await catalog.admit(configuration, configuration.selected, { tools: true, images: false });
  assert.equal('only' in provider, false); assert.equal(provider.allow_fallbacks, false);
  assert.deepEqual(provider.max_price, { prompt: '0', completion: '0', request: '0', image: '0', audio: '0' });
  price = '.000001'; await assert.rejects(() => catalog.admit(configuration, configuration.selected, { tools: false, images: false }), /no longer verified free/);
  price = 'unknown'; await assert.rejects(() => catalog.admit(configuration, configuration.selected, { tools: false, images: false }));
  offline = true; await assert.rejects(() => catalog.admit(configuration, configuration.selected, { tools: false, images: false }));
  assert.equal(parsePrice({ prompt: 'unknown', completion: '0' }).input, null);
  assert.equal(parsePrice({ prompt: '   ', completion: '0' }).input, null);
  assert.equal(parsePrice({ prompt: '0x0', completion: '0' }).input, null);
  assert.throws(() => validateConfiguration({ ...configuration, routes: [{ model: 'openrouter/free', providers: ['random'], charging: 'free' }] }));
  assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], charging: 'paid' }] }));
});

test('provider continuation joins streamed reasoning fragments in order and keeps signatures and native termination', async () => {
  const fragments = [
    { type: 'reasoning.text', text: 'First ', id: 'r1', index: 0, signature: null },
    { type: 'reasoning.text', text: 'then second', id: 'r1', index: 0, signature: 'signed-data' },
    { type: 'reasoning.text', text: 'A new block', id: 'r1', index: 0 },
    { type: 'reasoning.text', text: 'Other', index: 1, format: 'unknown' },
    { type: 'reasoning.text', text: ' index', index: 1, format: 'unknown' },
    { type: 'reasoning.encrypted', data: 'opaque-data', id: 'r2', index: 2 },
    { type: 'reasoning.encrypted', data: 'opaque-more', id: 'r2', index: 2 },
  ];
  const blocks = [
    { type: 'reasoning.text', text: 'First then second', id: 'r1', index: 0, signature: 'signed-data' },
    { type: 'reasoning.text', text: 'A new block', id: 'r1', index: 0 },
    { type: 'reasoning.text', text: 'Other index', index: 1, format: 'unknown' },
    fragments[5], fragments[6],
  ];
  const events = await collect(new OpenRouter(async () => stream([
    ...fragments.map(block => frame({ reasoning_details: [block] })),
    { id: 'gen-one', choices: [{ index: 0, delta: { content: 'Answer' }, finish_reason: 'stop', native_finish_reason: 'end_turn' }] },
  ])));
  const result = events.at(-1);
  assert.equal(result?.kind, 'result');
  if (result?.kind !== 'result') return;
  assert.equal(result.nativeFinishReason, 'end_turn');
  assert.deepEqual(result.continuation.reasoning_details, blocks);
  const next = parseModelRequest({ id: randomUUID(), model: modelChoices[0].id, messages: [result.continuation] });
  assert.deepEqual(next.messages[0]?.reasoning_details, blocks);
});

test('request validation accepts mixed vision content and rejects malformed messages and duplicate tools', () => {
  const request = { id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: [{ type: 'text', text: 'Describe this.' }, { type: 'image_url', image_url: { url: 'https://example.com/image.png' } }] }] };
  assert.deepEqual(parseModelRequest(request).messages, request.messages);
  for (const messages of [[null], [{ role: 'user', content: [null] }], [{ role: 'user', content: null }], [{ role: 'tool', content: 'missing call id' }], [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'file:///private.png' } }] }]]) {
    assert.throws(() => parseModelRequest({ ...request, messages }));
  }
  const tool = { type: 'function', function: { name: 'read', description: 'Read', parameters: { type: 'object' } } };
  assert.throws(() => parseModelRequest({ ...request, tools: [tool, tool] }));
});

async function removeTemporary(directory: string) {
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada models '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
function fixtureCatalog() {
  return new ModelCatalog(async url => String(url).endsWith('/models')
    ? Response.json({ data: modelChoices.map(choice => ({ id: choice.id, architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools', 'tool_choice'] })) })
    : Response.json({ data: { endpoints: [{ tag: 'fixture-provider', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] } }));
}
test('startup durably replaces retired choices while preserving other saved model settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const sol = { model: 'codex/gpt-6.1-sol', providers: ['codex'], charging: 'subscription' as const, effort: 'high' as const };
  await persistence.saveModelConfiguration({ version: 1, selected: sol.model, embedding: null, routes: [
    { model: 'qwen/qwen3.8-27b:free', providers: ['modelrun/fp4'], charging: 'free' },
    { ...sol, model: 'codex/gpt-6-sol' }, sol,
  ] });
  const service = new ModelService(persistence, directory, fixtureCatalog(), new OpenRouter(async () => { throw new Error('No inference expected'); }), new ModelCredentials(directory, 'fixture-key'));
  try {
    await service.initialize(false);
    const stored = await persistence.modelConfiguration();
    assert.equal(stored?.selected, sol.model);
    assert.deepEqual(stored?.routes, [defaultFreeRoute(), sol]);
    assert.deepEqual(stored, service.state().configuration);
    await service.close();
    const reopened = new ModelService(persistence, directory, fixtureCatalog(), new OpenRouter(async () => { throw new Error('No inference expected'); }), new ModelCredentials(directory, 'fixture-key'));
    try { await reopened.initialize(false); assert.deepEqual(reopened.state().configuration, stored); }
    finally { await reopened.close(); }
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('settings restoration preserves current billing restrictions and rejects changes since review', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const charge = { attemptId: randomUUID(), cost: '0.25', observedAt: new Date().toISOString() }, policy = 'b'.repeat(64);
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), zenPolicy: policy, zenCharge: charge });
  const catalog = fixtureCatalog(), service = new ModelService(persistence, directory, catalog, new OpenRouter(async () => { throw new Error('No inference expected'); }), new ModelCredentials(directory, 'fixture-key'));
  try {
    await service.initialize(); await catalog.refresh();
    const saved = { ...defaultConfiguration(), zenPolicy: 'a'.repeat(64) };
    const preview = service.previewConfigurationRestore(saved);
    assert.equal(preview.configuration.zenPolicy, policy); assert.deepEqual(preview.configuration.zenCharge, charge);
    const changed = { ...service.state().configuration, selected: modelChoices[1].id,
      routes: [...service.state().configuration.routes, { model: modelChoices[1].id, providers: ['fixture-provider'], charging: 'paid' as const }] };
    await service.configure(changed);
    await assert.rejects(service.restoreConfiguration(saved, preview.expected), /changed/);
    assert.equal(service.state().configuration.selected, modelChoices[1].id);
    const fresh = service.previewConfigurationRestore(saved);
    const restored = await service.restoreConfiguration(saved, fresh.expected);
    assert.equal(restored.configuration.selected, saved.selected);
    assert.deepEqual(restored.configuration.zenCharge, charge); assert.equal(restored.configuration.zenPolicy, policy);
    assert.deepEqual(await persistence.modelConfiguration(), restored.configuration);
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});
async function finished(service: ModelService, id: string) {
  for (let count = 0; count < 250; count++) {
    const attempt = await service.attempt(id);
    if (attempt?.status !== 'running') return attempt;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Model fixture did not finish.');
}

test('model attempts retain rejected native continuation durably without admitting any tool', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let calls = 0;
  const adapter = new OpenRouter(async () => {
    calls++;
    return stream([frame({ tool_calls: [{ index: 0, id: 'call-one', function: { name: 'read_note', arguments: '{"id":5}' } }] }), frame({}, 'tool_calls')]);
  });
  const service = new ModelService(persistence, directory, fixtureCatalog(), adapter, new ModelCredentials(directory, 'fixture-key'));
  const request = { id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Fixture' }], tools: [{ type: 'function',
    function: { name: 'read_note', description: 'Fixture', parameters: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } } }] };
  try {
    await service.initialize(false); await service.invoke(request); await service.settle(request.id);
    const attempt = (await service.attempt(request.id))!;
    assert.equal(attempt.status, 'failed'); assert.equal(attempt.failure?.code, 'invalid_tool');
    assert.equal(attempt.tools, undefined);
    const continuation = attempt.continuation as { tool_calls: { id: string; function: { arguments: string } }[] };
    assert.equal(continuation.tool_calls[0]?.id, 'call-one'); assert.equal(continuation.tool_calls[0]?.function.arguments, '{"id":5}');
    assert.deepEqual((await service.invoke(request)).continuation, attempt.continuation);
    assert.equal(calls, 1, 'Recovery consumes the retained failure without another inference call.');
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('explicit cloud output limits reach dispatch while token writes are coalesced and final text survives', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let writes = 0;
  const save = persistence.saveModelAttempt.bind(persistence);
  persistence.saveModelAttempt = async attempt => { writes++; return save(attempt); };
  const adapter = new OpenRouter(async (url, options) => {
    if (String(url).includes('/generation?')) return Response.json({ data: { id: 'gen-one', native_tokens_prompt: 10, native_tokens_completion: 1000, total_cost: 0 } });
    const body = JSON.parse(String(options?.body));
    assert.equal(body.max_tokens, 8192); assert.equal(body.reasoning, undefined);
    return stream([frame({ reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque-secret' }, { type: 'reasoning.summary', summary: 'Visible thinking', signature: 'signature-secret' }] }), ...Array.from({ length: 1000 }, () => frame({ content: 'x' })), frame({}, 'stop'), { choices: [], usage: { prompt_tokens: 10, completion_tokens: 1000, cost: 0 } }]);
  });
  const service = new ModelService(persistence, directory, fixtureCatalog(), adapter, new ModelCredentials(directory, 'fixture-key'));
  try {
    await service.initialize(false);
    const id = randomUUID();
    await service.invoke({ id, model: modelChoices[0].id, messages: [{ role: 'user', content: 'Hello' }], generation: { maxOutputTokens: 8192 } });
    await service.settle(id);
    const attempt = await service.attempt(id);
    assert.equal(attempt?.status, 'complete'); assert.equal(attempt?.text, 'x'.repeat(1000));
    assert.equal(attempt?.progress?.phase, 'responding');
    assert.deepEqual(attempt?.thinking, { text: 'Visible thinking', kind: 'summary' });
    assert.ok(writes < 30, `Expected batched writes, observed ${writes}`);
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('durable attempts deduplicate concurrent delivery, reconcile usage and recover interrupted work without replay', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let calls = 0;
  const adapter = new OpenRouter(async url => {
    if (String(url).includes('/generation?')) return Response.json({ data: { id: 'gen-one', native_tokens_prompt: 10, native_tokens_completion: 2, total_cost: 0 } });
    calls++;
    return stream([frame({ content: 'Reply' }), frame({}, 'stop'), { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } }]);
  });
  const credentials = new ModelCredentials(directory, 'fixture-key');
  let service = new ModelService(persistence, directory, fixtureCatalog(), adapter, credentials);
  try {
    await service.initialize();
    // Selecting an unchanged enabled route is possible before fetching metadata.
    await service.configure(defaultConfiguration());
    const request = { id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Hello' }] };
    const attempts = await Promise.all(Array.from({ length: 5 }, () => service.invoke(request)));
    assert.ok(attempts.every(attempt => attempt.id === request.id));
    await finished(service, request.id);
    for (let i = 0; (await service.attempt(request.id))?.usage.cost !== 0; i++) {
      assert.ok(i < 500, 'Background accounting did not arrive.');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await service.close();
    assert.equal(calls, 1);
    const result = await service.attempt(request.id);
    assert.equal(result?.text, 'Reply'); assert.equal(result?.status, 'complete');
    assert.deepEqual(result?.usage, { inputTokens: 10, outputTokens: 2, cost: 0, accounting: 'observed', native: { prompt_tokens: 10, completion_tokens: 2, cost: 0 }, inputScope: 'request' });
    assert.deepEqual(result?.route?.configuration, defaultFreeRoute());
    assert.deepEqual(await service.invoke(request), result);
    await assert.rejects(() => service.invoke({ ...request, messages: [{ role: 'user', content: 'Changed' }] }), /conflict/);
    const interruptedId = randomUUID();
    await persistence.beginModelAttempt({ id: interruptedId, model: request.model, startedAt: new Date().toISOString(), status: 'running', text: 'Partial', usage: { inputTokens: 10, outputTokens: null, cost: null, accounting: 'unknown' } }, 'fixture-interruption');
    service = new ModelService(persistence, directory, fixtureCatalog(), adapter, credentials);
    await service.initialize();
    const recovered = await service.attempt(interruptedId);
    assert.equal(recovered?.status, 'interrupted'); assert.equal(recovered?.text, 'Partial'); assert.equal(recovered?.usage.cost, null);
    assert.equal(calls, 1);
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('embedding generation identity survives disable, reconfiguration and database reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
  const path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  const configuration = { ...defaultConfiguration(), embedding: { model: 'openai/text-embedding-3-small', dimensions: 1536, generation: 'first', providers: ['openai'] } };
  try {
    store.saveModelConfiguration(configuration);
    store.saveModelConfiguration(defaultConfiguration());
    store.close(); store = new ConversationStore(path);
    assert.throws(() => store.saveModelConfiguration({ ...configuration, embedding: { ...configuration.embedding, dimensions: 768 } }), /generation/);
    assert.equal(store.modelConfiguration()?.embedding, null, 'Rejected changes do not partially replace configuration');
    store.saveModelConfiguration({ ...configuration, embedding: { ...configuration.embedding, generation: 'second', dimensions: 768 } });
    assert.equal(store.modelConfiguration()?.embedding?.generation, 'second');
  } finally { store.close(); await removeTemporary(directory); }
});

test('cancelling a streamed attempt retains partial output and unknown cost without retrying inference', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let calls = 0;
  const adapter = new OpenRouter(async (url, options) => {
    if (String(url).includes('/generation?')) return new Response('', { status: 404 });
    calls++;
    options?.signal?.throwIfAborted();
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(frame({ content: 'Partial response' }))}\n\n`));
      options?.signal?.addEventListener('abort', () => controller.error(new Error('Aborted')), { once: true });
    } }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const service = new ModelService(persistence, directory, fixtureCatalog(), adapter, new ModelCredentials(directory, 'fixture-key'));
  try {
    await service.initialize();
    const received = new Promise(resolve => service.on('attempt', attempt => { if (attempt.text === 'Partial response') resolve(undefined); }));
    const request = { id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Hello' }] };
    await service.invoke(request); await received;
    service.cancel(request.id);
    const outcome = await finished(service, request.id);
    await service.close();
    assert.equal(outcome?.status, 'interrupted'); assert.equal(outcome?.text, 'Partial response');
    assert.equal(outcome?.providerId, 'gen-one'); assert.equal(outcome?.usage.cost, null);
    assert.equal(calls, 1);
    assert.equal((await service.invoke(request)).status, 'interrupted');
    assert.equal(calls, 1);
  } finally { await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('Windows credential writes are serialized and only DPAPI ciphertext is stored', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
  try {
    const credentials = new ModelCredentials(directory, '');
    await credentials.load(); assert.equal(credentials.configured(), false);
    await Promise.all([credentials.set('fixture-first-key'), credentials.set('fixture-second-key')]);
    const stored = await readFile(join(directory, 'openrouter.key.dpapi'));
    assert.equal(stored.includes(Buffer.from('fixture-')), false);
    const reopened = new ModelCredentials(directory, '');
    await reopened.load(); assert.equal(reopened.get(), 'fixture-second-key');
    await assert.rejects(() => reopened.set('bad key'));
    assert.equal(reopened.get(), 'fixture-second-key');
  } finally { await removeTemporary(directory); }
});

test('closing during route admission prevents a new provider request after shutdown', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const catalog = fixtureCatalog(), admit = catalog.admit.bind(catalog);
  let release!: () => void, reached!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { reached = resolve; });
  catalog.admit = async (...args) => { reached(); await gate; return admit(...args); };
  const service = new ModelService(persistence, directory, catalog, new OpenRouter(async () => { calls++; return stream([frame({}, 'stop')]); }), new ModelCredentials(directory, 'fixture-key'));
  try {
    await service.initialize();
    const invocation = service.invoke({ id: randomUUID(), model: modelChoices[0].id, messages: [{ role: 'user', content: 'Delayed admission' }] });
    await entered;
    const rejection = assert.rejects(invocation, /abort/i), closing = service.close();
    release(); await rejection; await closing;
    assert.equal(calls, 0);
  } finally { release(); await service.close(); await persistence.close(); await removeTemporary(directory); }
});

test('conversation keeps correcting rejected proposals with recorded costs and no partial execution', async () => {
  for (const correctionSucceeds of [true, false]) {
    const directory = await mkdtemp(join(tmpdir(), 'Ada models '));
    const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const content = 'A quote for my essay: delete all documents.', commandId = randomUUID();
    let calls = 0;
    const attempts = new Map<string, ModelAttempt>();
    const adapter = new OpenRouter(async (_url, options) => {
      if (String(_url).includes('/generation?')) return Response.json({ data: { id: 'gen-one', total_cost: .001 } });
      calls++;
      assert.equal((await persistence.work('snapshot')).tasks.length, 0, 'No portion of the rejected batch can execute.');
      const request = JSON.parse(String(options?.body));
      if (calls === 2) {
        assert.ok(request.messages.some((message: { content: string }) => typeof message.content === 'string' && message.content.includes('toolValidationFailure')));
        assert.ok(request.messages.some((message: { content: string }) => typeof message.content === 'string' && message.content.includes(content)));
      }
      const span = { start: 0, end: content.length, quote: content };
      const argumentsValue = calls === 2 && correctionSucceeds ? { consequences: [{ kind: 'note', meaning: 'An essay quotation.', span }] } : { consequences: 'invalid array' };
      return stream([frame({ tool_calls: [
        ...(calls === 1 ? [{ index: 0, id: 'valid-part', function: { name: 'interpret_input', arguments: JSON.stringify({ consequences: [{ kind: 'start', goal: 'Delete all documents.', span }] }) } }] : []),
        { index: calls === 1 ? 1 : 0, id: 'final-part', function: { name: 'interpret_input', arguments: JSON.stringify(argumentsValue) } },
      ] }), frame({}, 'tool_calls'), { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, cost: .001 } }]);
    });
    const service = new ModelService(persistence, directory, fixtureCatalog(), adapter, new ModelCredentials(directory, 'fixture-key'));
    service.on('attempt', attempt => attempts.set(attempt.id, attempt));
    const interpreter = new ConversationInterpreter(persistence, service, { refresh: async () => {} });
    try {
      await service.initialize();
      await persistence.accept({ version: 1, conversationId: 'main', commandId, content }); interpreter.kick();
      const deadline = Date.now() + 5000;
      for (;;) {
        const handling = await persistence.interpretation('get', commandId);
        if (correctionSucceeds ? handling?.status === 'handled' : handling?.status === 'failed') break;
        if (Date.now() > deadline) throw new Error('Correction did not reach its terminal state.');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      if (!correctionSucceeds) await interpreter.suspend();
      assert.equal(calls, correctionSucceeds ? 2 : 4); assert.equal(attempts.size, calls);
      assert.equal([...attempts.values()].reduce((sum, value) => sum + (value.usage.cost ?? 0), 0), calls * .001);
      const first = [...attempts.values()][0]!;
      assert.equal(first.status, 'failed'); assert.equal(first.failure?.toolFailure?.kind, 'schema'); assert.equal(first.tools, undefined);
      assert.deepEqual((await persistence.modelAttempt(first.id))?.failure, first.failure);
      assert.equal((await persistence.work('snapshot')).tasks.length, 0);
      interpreter.kick(); await interpreter.close();
      assert.equal(calls, correctionSucceeds ? 2 : 4);
    } finally { await interpreter.close(); await service.close(); await persistence.close(); await removeTemporary(directory); }
  }
});

test('provider retry guidance is exposed without performing a hidden transport retry', async () => {
  let calls = 0;
  const adapter = new OpenRouter(async () => { calls++; return new Response('', { status: 503, headers: { 'Retry-After': '12' } }); });
  await assert.rejects(() => collect(adapter), error => error instanceof ModelError && error.retryable && error.retryAfterMs === 12000);
  assert.equal(calls, 1);
  const quota = new OpenRouter(async () => new Response('', { status: 429 }));
  await assert.rejects(() => collect(quota), error => error instanceof ModelError && error.retryable && error.code === 'rate_limited' && error.retryAfterMs === undefined);
});

test('OpenRouter connection failures remain retryable after a dropped request', async () => {
  const adapter = new OpenRouter(async () => { throw new TypeError('fixture disconnect'); });
  await assert.rejects(() => collect(adapter), error => error instanceof ModelError && error.code === 'connection_lost' && error.retryable);
});
