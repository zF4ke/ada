import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ZenCatalog, parseZenEvidence, zenSources } from '../apps/server/src/models/zen-catalog.ts';
import { Zen } from '../apps/server/src/models/zen.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { zenChoice } from '../packages/protocol/src/models.ts';

const id = zenChoice.id;
const inventory = { data: [{ id }] };
const metadata = { opencode: { models: { [id]: { id, tool_call: true, cost: { input: 0, output: 0, cache_read: 0 } } } } };
const documentation = `## Endpoints
| Model | Model ID | Endpoint | SDK |
| Muse Spark 1.3 Contributor Free | ${id} | https://opencode.ai/zen/v1/responses | fixture |
## Pricing
| Model | Input | Output | Cached Read | Cached Write |
| Muse Spark 1.3 Contributor Free | Free | Free | Free | - |

- Muse Spark 1.3 Contributor Free is available for a limited time.
## Privacy
Fixture privacy introduction.

- Muse Spark 1.3 Contributor Free: Fixture permission to use requests for training.
## Other
Not part of this model’s terms.
`;
const fixtureTransport: typeof fetch = async url => String(url) === zenSources.catalog ? Response.json(inventory) : String(url) === zenSources.metadata ? Response.json(metadata) : new Response(documentation);

test('Zen admission checks exact inventory, prices, endpoint and accepted policy without guessing expiry or quota', async () => {
  let currentDocument = documentation, currentMetadata: unknown = metadata, currentInventory: unknown = inventory, offline = false;
  const catalog = new ZenCatalog(async url => {
    if (offline) return new Response('', { status: 503 });
    return String(url) === zenSources.catalog ? Response.json(currentInventory) : String(url) === zenSources.metadata ? Response.json(currentMetadata) : new Response(currentDocument);
  });
  await catalog.refresh(); const policy = catalog.policy()!;
  assert.ok(policy.revision); assert.equal(catalog.read().endpoints[0]?.price.input, 0);
  await catalog.admit(policy.revision, { tools: true, images: false });
  await assert.rejects(() => catalog.admit(undefined, { tools: false, images: false }), /data use/);
  currentDocument = documentation.replace('training.', 'training and sharing.');
  await assert.rejects(() => catalog.admit(policy.revision, { tools: true, images: false }), /data use/);
  currentDocument = documentation;
  const changedGlobal = parseZenEvidence(inventory, metadata, documentation.replace('## Privacy\n', '## Privacy\nAll models now have additional retention.\n\n'));
  assert.notEqual(changedGlobal.policy.revision, policy.revision);
  assert.match(changedGlobal.policy.text, /additional retention/);
  for (const bad of [{ input: 1, output: 0, cache_read: 0 }, { input: 0, output: 0, cache_read: 0, request: 0 }, { input: '0', output: 0, cache_read: 0 }]) {
    currentMetadata = { opencode: { models: { [id]: { id, tool_call: true, cost: bad } } } };
    await assert.rejects(() => catalog.admit(policy.revision, { tools: true, images: false }), /could not be verified/);
  }
  currentMetadata = metadata; currentInventory = { data: [{ id: 'muse-spark-1.3' }] };
  await assert.rejects(() => catalog.admit(policy.revision, { tools: true, images: false }));
  currentInventory = inventory; offline = true;
  await assert.rejects(() => catalog.admit(policy.revision, { tools: true, images: false }));
  assert.ok(catalog.read().error); assert.equal(catalog.policy(), null);
  for (const badDocument of [documentation.replace('| Free | Free | Free |', '| $1 | Free | Free |'), documentation.replace('/v1/responses', '/v1/chat/completions'), documentation + '\n## Privacy\nAmbiguous', documentation.replace('| - |', '| Free |')]) {
    assert.throws(() => parseZenEvidence(inventory, metadata, badDocument));
  }
});

test('Zen service owns the tool round trip, keeps connector keys separate and retains durable accounting', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Zen '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let requests = 0, reportedCost = '0';
  let pauseMetadata = false, admissionReached: (() => void) | undefined, releaseAdmission: (() => void) | undefined;
  const delayedMetadata: typeof fetch = async (url, options) => {
    if (pauseMetadata && String(url) === zenSources.catalog) { admissionReached?.(); await new Promise<void>(resolve => { releaseAdmission = resolve; }); }
    return fixtureTransport(url, options);
  };
  const nativeCall = { type: 'function_call', id: 'item-note', call_id: 'call-note', name: 'read_note', arguments: '{"id":"note"}', status: 'completed' };
  const adapter = new Zen(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer zen-fixture-key');
    assert.equal(new Headers(options?.headers).get('x-opencode-session'), 'task-fixture');
    requests++;
    if (requests === 2) {
      assert.deepEqual(body.input[1], nativeCall);
      assert.deepEqual(body.input[2], { type: 'function_call_output', call_id: 'call-note', output: 'Retained note' });
    }
    const output = requests === 1 ? [nativeCall] : [{ type: 'message', id: 'answer', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'I read the note.' }] }];
    return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: { id: `response-${requests}`, status: 'completed', output, usage: { input_tokens: 4, output_tokens: 2 } } })}\n\ndata: ${JSON.stringify({ type: 'ping', cost: reportedCost })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const noRouter = new OpenRouter(async () => { throw new Error('Unexpected OpenRouter inference or accounting request'); });
  const service = new ModelService(persistence, directory, new ModelCatalog(async () => new Response('', { status: 503 })), noRouter, new ModelCredentials(directory, ''), {
    catalog: new ZenCatalog(delayedMetadata), adapter, credentials: new ModelCredentials(directory, 'zen-fixture-key', 'zen'),
  });
  const wait = async (attemptId: string) => {
    for (let i = 0; i < 100; i++) { const attempt = await service.attempt(attemptId); if (attempt?.endedAt) return attempt; await new Promise(resolve => setTimeout(resolve, 10)); }
    throw new Error('Fixture attempt did not end');
  };
  try {
    await service.initialize(); await service.refresh();
    assert.equal(service.state().configured, false); assert.equal(service.state().connections?.zen, true);
    await service.configure({ ...service.state().configuration, selected: id, routes: [...service.state().configuration.routes, { model: id, providers: ['zen'], charging: 'free' }] });
    const first = { id: randomUUID(), model: id, sessionId: 'task-fixture', messages: [{ role: 'user', content: 'Read my note' }], tools: [{ type: 'function', function: { name: 'read_note', description: 'Read', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } } }] };
    await assert.rejects(() => service.invoke(first), /data use/); assert.equal(requests, 0);
    await service.configure({ ...service.state().configuration, zenPolicy: service.state().zenPolicy!.revision });
    await service.invoke(first); const proposed = await wait(first.id);
    assert.equal(proposed.status, 'complete'); assert.equal(proposed.tools?.[0]?.id, 'call-note');
    assert.equal(proposed.usage.cost, 0); assert.equal(proposed.usage.costDecimal, '0'); assert.equal(proposed.accountingPending, false);
    assert.equal(proposed.route?.policy?.revision, service.state().zenPolicy?.revision);
    const second = { ...first, id: randomUUID(), messages: [...first.messages, proposed.continuation, { role: 'tool', tool_call_id: 'call-note', content: 'Retained note' }] };
    await service.invoke(second); const answer = await wait(second.id);
    assert.equal(answer.status, 'complete'); assert.equal(answer.text, 'I read the note.');
    await service.invoke(second); assert.equal(requests, 2);
    await service.configure({ ...service.state().configuration, zenPolicy: undefined });
    await assert.rejects(() => service.invoke({ ...first, id: randomUUID() }), /data use/); assert.equal(requests, 2);
    assert.equal(service.state().connections?.openrouter, false);
    await service.configure({ ...service.state().configuration, zenPolicy: service.state().zenPolicy!.revision });
    pauseMetadata = true;
    const reached = new Promise<void>(resolve => { admissionReached = resolve; });
    const delayed = { ...first, id: randomUUID() };
    const pending = service.invoke(delayed);
    await reached;
    await service.configure({ ...service.state().configuration, zenPolicy: undefined });
    releaseAdmission!(); await pending;
    assert.equal((await wait(delayed.id)).failure?.code, 'data_policy'); assert.equal(requests, 2);
    pauseMetadata = false;
    await service.configure({ ...service.state().configuration, zenPolicy: service.state().zenPolicy!.revision });
    reportedCost = '0.01';
    const charged = { ...first, id: randomUUID() };
    await service.invoke(charged); const stopped = await wait(charged.id);
    assert.equal(stopped.failure?.code, 'price_changed'); assert.equal(stopped.usage.cost, .01);
    assert.equal(service.state().configuration.zenCharge?.attemptId, charged.id);
    assert.equal((await persistence.modelConfiguration())?.zenCharge?.cost, '0.01');
    await assert.rejects(() => service.invoke({ ...first, id: randomUUID() }), /paused after a charge/); assert.equal(requests, 3);
    await assert.rejects(() => service.configure({ ...service.state().configuration, zenCharge: undefined }), /Review the reported/);
    await service.reviewZenCharge(); reportedCost = '0';
    const resumed = { ...first, id: randomUUID() }; await service.invoke(resumed); await wait(resumed.id);
    const saveConfiguration = persistence.saveModelConfiguration.bind(persistence);
    persistence.saveModelConfiguration = async configuration => { if (configuration.zenCharge) throw new Error('Fixture configuration write failure'); return saveConfiguration(configuration); };
    reportedCost = '0.01';
    const unsaved = { ...first, id: randomUUID() }; await service.invoke(unsaved); await wait(unsaved.id);
    await assert.rejects(() => service.invoke({ ...first, id: randomUUID() }), /storage is unavailable/);
    assert.equal(requests, 5);
    persistence.saveModelConfiguration = saveConfiguration;
    await service.close();
    const recovered = new ModelService(persistence, directory, new ModelCatalog(async () => new Response('', { status: 503 })), noRouter, new ModelCredentials(directory, ''), {
      catalog: new ZenCatalog(fixtureTransport), adapter, credentials: new ModelCredentials(directory, 'zen-fixture-key', 'zen'),
    });
    try {
      await recovered.initialize();
      assert.equal(recovered.state().configuration.zenCharge?.attemptId, unsaved.id, 'A retained charge restores the block after failed configuration persistence');
      await assert.rejects(() => recovered.invoke({ ...first, id: randomUUID() }), /paused after a charge/);
      assert.equal(requests, 5);
    } finally { await recovered.close(); }
  } finally {
    await service.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Zen '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
