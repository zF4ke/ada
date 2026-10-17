import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { resolveRetainedImages } from '../apps/server/src/models/retained-images.ts';
import { parseModelRequest, type ChatMessage } from '../apps/server/src/models/request.ts';
import { modelInputSize } from '../apps/server/src/models/input-size.ts';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';
import type { KnowledgeOffer } from '../packages/protocol/src/activation.ts';

for (const captureTool of ['screen_observe', 'screen_act']) for (const vision of [true, false]) test(`${captureTool} image ${vision ? 'reaches the next task model as verified pixels without a second model call' : 'keeps text-only routes on explicit image inspection'}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada inline screen fixture ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let work: WorkCoordinator | undefined;
  try {
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nAAAAABJRU5ErkJggg==', 'base64');
    const asset = await new KnowledgeAssets(directory, persistence).stage(bytes);
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'Disposable screen capture.' } });
    const [record] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content: { kind: 'asset', name: 'Fixture', purpose: 'Screen capture', mediaType: 'image/png', ...asset }, links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
    const reference = { recordId: record!.recordId, revisionId: record!.revisionId }, observation = randomUUID();
    const feedbackStates: { running: boolean; waiting: boolean }[] = [];
    class FakeScreen extends ScreenTools {
      override async execute() { return { outcome: 'succeeded' as const, released: true, value: { observation, image: reference, scope: 'foreground-window-screen-rectangle' } }; }
      override async taskState(_taskId: string, running: boolean, waiting: boolean) { feedbackStates.push({ running, waiting }); }
    }
    const state: ModelState = { configuration: { version: 1, selected: 'fixture', routes: [{ model: 'fixture', charging: 'free', providers: ['fixture'] }], embedding: null }, catalog: [{ id: 'fixture', name: 'Fixture', observedAt: new Date().toISOString(), modalities: vision ? ['text', 'image'] : ['text'], endpoints: [], intelligence: null }], embeddingMetadata: null, configured: true, liveVerified: [] };
    const attempts = new Map<string, ModelAttempt>(), calls: { messages: ChatMessage[] }[] = []; let step = 0;
    const models = { state: () => state, cancel() {}, async attempt(id: string) { return attempts.get(id); }, async invoke(raw: unknown) {
      const request = raw as { id: string; model: string; messages: ChatMessage[] }; calls.push(request);
      const last = request.messages.at(-1), context = last?.role === 'user' && typeof last.content === 'string' ? JSON.parse(last.content) : {};
      const offer = context.knowledge?.knowledgeOffer as KnowledgeOffer | undefined;
      const index = offer ? -1 : step++, name = offer ? 'select_knowledge' : ['discover_tools', captureTool, 'ask_owner', 'ask_owner'][index]!;
      assert.ok(name, 'Routine screen reading must not add another model invocation.');
      if (index === 3) assert.deepEqual(feedbackStates.at(-1), { running: true, waiting: false }, 'Resumed computer work must restore its glow before model inference.');
      if (index === 2) {
        const captured = request.messages.find(message => message.images?.length);
        assert.equal(Boolean(captured), vision);
        if (vision) {
          assert.deepEqual(captured!.images, [reference]); assert.equal(modelInputSize({ messages: request.messages }).images, 1);
          assert.ok(!JSON.stringify(request).includes(bytes.toString('base64')), 'Durable operation requests retain references rather than encoded image copies.');
          const parsed = parseModelRequest({ ...request, model: 'fixture' });
          const expanded = await resolveRetainedImages(parsed.messages, persistence, directory, new AbortController().signal);
          const image = expanded.flatMap(message => Array.isArray(message.content) ? message.content : []).find(part => part.type === 'image_url');
          assert.equal(image?.image_url.url, `data:image/png;base64,${bytes.toString('base64')}`);
          assert.ok(expanded.every(message => !message.images));
          assert.deepEqual(await resolveRetainedImages(parsed.messages, persistence, directory, new AbortController().signal), expanded);
        }
      }
      const tools = [{ id: randomUUID(), name, arguments: offer ? { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Fixture screen evidence.' })), exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Preexisting fixture.' })), gaps: [] } : index === 0 ? { families: ['screen'] } : index === 1 ? captureTool === 'screen_act' ? { observation, action: 'click', x: 1, y: 1 } : { target: 'foreground', mode: 'interactive' } : { question: 'Fixture inspection complete.' } }];
      const result: ModelAttempt = { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '', usage: { inputTokens: 10, outputTokens: 10, cost: 0, accounting: 'observed' }, tools, continuation: { role: 'assistant', content: null, tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } };
      attempts.set(result.id, result); return result;
    } };
    const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')), undefined, new FakeScreen());
    work = new WorkCoordinator(persistence, models, tools, 1, () => 5); const faults: unknown[] = []; work.on('fault', error => faults.push(error)); await work.initialize();
    const taskId = randomUUID(); await work.command({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Inspect the disposable screen.', model: 'fixture' });
    const deadline = Date.now() + 10000;
    while ((await persistence.work('task', taskId))?.status !== 'waiting') { assert.deepEqual(faults, []); assert.ok(Date.now() < deadline); await new Promise(done => setTimeout(done, 20)); }
    assert.equal(step, 3); assert.ok(calls.length <= 4); assert.ok(!(await persistence.work('attempts', taskId)).some(attempt => attempt.adapter === 'inspect_image'));
    while (!feedbackStates.some(state => state.running && state.waiting)) { assert.ok(Date.now() < deadline); await new Promise(done => setTimeout(done, 10)); }
    const waitingTask = (await persistence.work('task', taskId))!;
    await work.command({ kind: 'answer', taskId, revision: waitingTask.revision, commandId: randomUUID(),
      questionId: (waitingTask.continuation as { ownerQuestionId: string }).ownerQuestionId, answer: { selections: [], text: 'Continue the fixture.' } });
    while (step < 4 || (await persistence.work('task', taskId))?.status !== 'waiting') { assert.deepEqual(faults, []); assert.ok(Date.now() < deadline); await new Promise(done => setTimeout(done, 10)); }
    assert.deepEqual(faults, []);
    await work.command({ kind: 'pause', taskId, revision: (await persistence.work('task', taskId))!.revision, commandId: randomUUID() });
    assert.ok(feedbackStates.some(state => !state.running), 'Pause must clear native feedback even while the task waits for its owner.');
    await assert.rejects(resolveRetainedImages([{ role: 'user', content: 'Missing image', images: [{ ...reference, revisionId: randomUUID() }] }], persistence, directory, new AbortController().signal), /unavailable/);
  } finally { await work?.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
