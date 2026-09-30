import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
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
import { OpenCodeCli } from '../apps/server/src/models/opencode-cli.ts';
import { zenChoice, cliChoice } from '../packages/protocol/src/models.ts';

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

test('CLI service owns the tool round trip through text blocks with shared Zen policy and accounting', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Zen '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let spawns = 0;
  const calls: string[][] = [];
  const cli = new OpenCodeCli((_command, args, _options) => {
    writeFileSync(join(_options.cwd, 'ada-boundary-ready.json'), JSON.stringify({ version: 1 }));
    spawns++;
    const stdout = new EventEmitter(), errors = new EventEmitter(), child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; killCount: number; kill: () => void };
    child.stdout = stdout; child.stderr = errors; child.killCount = 0;
    child.kill = () => { child.killCount++; process.nextTick(() => child.emit('close', null)); };
    calls.push(args);
    const script = spawns === 1
      ? [JSON.stringify({ type: 'text', part: { type: 'text', text: `Calling <tool_call>\n${JSON.stringify({ name: 'read_note', arguments: { id: 'note' } })}\n</tool_call>` } }),
        JSON.stringify({ type: 'step_finish', part: { tokens: { total: 30, input: 24, output: 6 }, cost: 0 } })]
      : [JSON.stringify({ type: 'text', part: { type: 'text', text: 'I read the note.' } }),
        JSON.stringify({ type: 'step_finish', part: { tokens: { total: 40, input: 30, output: 10 }, cost: 0 } })];
    void (async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      for (const line of script) {
        await new Promise(resolve => setTimeout(resolve, 5));
        stdout.emit('data', Buffer.from(`${line}\n`));
      }
      await new Promise(resolve => setTimeout(resolve, 5));
      child.emit('close', 0);
    })();
    const done = new Promise<number | null>(resolve => { child.once('close', resolve); });
    return { child: child as unknown as import('node:child_process').ChildProcess, done };
  }, () => 'C:\\fixture\\opencode.exe');
  const noRouter = new OpenRouter(async () => { throw new Error('Unexpected OpenRouter inference or accounting request'); });
  const service = new ModelService(persistence, directory, new ModelCatalog(async () => new Response('', { status: 503 })), noRouter, new ModelCredentials(directory, ''), {
    catalog: new ZenCatalog(fixtureTransport), adapter: new Zen(async () => { throw new Error('Unexpected direct Zen request'); }), credentials: new ModelCredentials(directory, 'zen-fixture-key', 'zen'),
  }, cli);
  const wait = async (attemptId: string) => {
    for (let i = 0; i < 100; i++) { const attempt = await service.attempt(attemptId); if (attempt?.endedAt) return attempt; await new Promise(resolve => setTimeout(resolve, 10)); }
    throw new Error('Fixture attempt did not end');
  };
  try {
    await service.initialize(); await service.refresh();
    assert.equal(service.state().configured, false); assert.equal(service.state().connections?.zen, true);
    await service.configure({ ...service.state().configuration, selected: cliChoice.id, routes: [...service.state().configuration.routes, { model: cliChoice.id, providers: ['opencodecli'], charging: 'free' }] });
    const first = { id: randomUUID(), model: cliChoice.id, sessionId: 'task-fixture', messages: [{ role: 'user', content: 'Read my note' }], tools: [{ type: 'function', function: { name: 'read_note', description: 'Read', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } } }] };
    await assert.rejects(() => service.invoke(first), /data use/); assert.equal(spawns, 0);
    await service.configure({ ...service.state().configuration, zenPolicy: service.state().zenPolicy!.revision });
    await service.invoke(first); const proposed = await wait(first.id);
    assert.equal(proposed.status, 'complete'); assert.match(proposed.tools?.[0]?.id ?? '', /^cli-call-[a-f0-9-]+-0$/);
    assert.equal((proposed.continuation as { tool_calls?: { id: string }[] }).tool_calls?.[0]?.id, proposed.tools?.[0]?.id);
    assert.equal(proposed.usage.cost, 0); assert.equal(proposed.usage.costDecimal, '0'); assert.equal(proposed.accountingPending, false);
    assert.equal(proposed.route?.policy?.revision, service.state().zenPolicy?.revision);
    const second = { ...first, id: randomUUID(), messages: [...first.messages, proposed.continuation, { role: 'tool', tool_call_id: proposed.tools![0]!.id, content: 'Retained note' }] };
    await service.invoke(second); const answer = await wait(second.id);
    assert.equal(answer.status, 'complete'); assert.equal(answer.text, 'I read the note.');
    await service.invoke(second); assert.equal(spawns, 2);
    await service.configure({ ...service.state().configuration, zenPolicy: undefined });
    await assert.rejects(() => service.invoke({ ...first, id: randomUUID() }), /data use/); assert.equal(spawns, 2);
    assert.equal(service.state().connections?.openrouter, false);
    await service.configure({ ...service.state().configuration, zenPolicy: service.state().zenPolicy!.revision });
    await service.close();
    const recovered = new ModelService(persistence, directory, new ModelCatalog(async () => new Response('', { status: 503 })), noRouter, new ModelCredentials(directory, ''), {
      catalog: new ZenCatalog(fixtureTransport), adapter: new Zen(async () => { throw new Error('Unexpected direct Zen request'); }), credentials: new ModelCredentials(directory, 'zen-fixture-key', 'zen'),
    }, cli);
    try {
      await recovered.initialize();
      assert.deepEqual(recovered.state().configuration.routes.find(route => route.model === cliChoice.id), { model: cliChoice.id, providers: ['opencodecli'], charging: 'free' });
      assert.equal(recovered.state().configuration.zenPolicy, service.state().zenPolicy?.revision);
    } finally { await recovered.close(); }
  } finally {
    await service.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Zen '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
