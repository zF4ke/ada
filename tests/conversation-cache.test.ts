import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { cacheableConversationMessages } from '../apps/server/src/conversation/transcript.ts';
import { boundConversationContext } from '../apps/server/src/conversation/context.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { OpenRouter, parseUsage } from '../apps/server/src/models/openrouter.ts';

test('native conversation receipts require an actually committed interpretation on the same model', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada conversation receipt ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  const model = 'codex/gpt-6.1-sol';
  try {
    const first = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Keep this detail.' };
    store.accept(first);
    const request = parseModelRequest({ id: randomUUID(), model, messages: [{ role: 'user', content: first.content }] });
    store.interpretation.prepare(first.commandId, request);
    const consequences = [{ kind: 'clarify' as const, text: 'Which detail should I keep?', span: { start: 0, end: first.content.length, quote: first.content } }];
    const continuation = { role: 'assistant', content: null, tool_calls: [{ id: 'committed-call', type: 'function', function: { name: 'interpret_input', arguments: JSON.stringify({ consequences }) } }] };
    store.beginModelAttempt({ id: request.id, model, startedAt: new Date().toISOString(), status: 'complete', text: '', continuation,
      usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' } }, 'fixture');
    const second = { ...first, commandId: randomUUID(), content: 'Continue.' }; store.accept(second);
    assert.deepEqual(store.interpretation.committedContinuation(second.commandId, model), [], 'A model proposal alone is not a committed result.');
    store.interpretation.commit(first.commandId, request.id, consequences);
    assert.equal(store.interpretation.get(first.commandId)?.status, 'needs_input');
    const receipt = store.interpretation.committedContinuation(second.commandId, model);
    assert.deepEqual(receipt[0], continuation);
    assert.equal(JSON.parse(receipt[1]!.content as string).outcome, 'committed');
    assert.equal(JSON.parse(receipt[1]!.content as string).commandId, first.commandId);
    assert.deepEqual(store.interpretation.committedContinuation(second.commandId, 'another-model'), []);
    const attempt = store.modelAttempt(request.id)!;
    attempt.continuation = { ...continuation, tool_calls: [{ ...continuation.tool_calls[0], function: { name: 'interpret_input', arguments: 'large receipt '.repeat(2000) } }] };
    store.saveModelAttempt(attempt);
    assert.deepEqual(store.interpretation.committedContinuation(second.commandId, model), [], 'Oversized prior calls rebuild instead of crowding out current conversation.');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a reduced prior prompt cannot hide a recent owner note on the next turn', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada recent owner note ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const note = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Hoje tenho de levar o pacote ao correio antes de fechar.' };
    store.accept(note);
    const noteRequest = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: JSON.stringify({ currentSource: note, history: { mode: 'append', items: [] } }) }] });
    store.interpretation.prepare(note.commandId, noteRequest);
    store.interpretation.commit(note.commandId, noteRequest.id, [{ kind: 'note', meaning: 'The owner must take the parcel to the post office today before it closes.', span: { start: 0, end: note.content.length, quote: note.content } }]);
    const unrelated = { ...note, commandId: randomUUID(), content: 'I like the blue theme.' };store.accept(unrelated);
    const reduced = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: JSON.stringify({ currentSource: unrelated, history: { mode: 'append', items: [] } }) }] });
    store.interpretation.prepare(unrelated.commandId, reduced);store.interpretation.commit(unrelated.commandId, reduced.id, [{ kind: 'reply', text: 'Understood.', span: { start: 0, end: unrelated.content.length, quote: unrelated.content } }]);
    const question = { ...note, commandId: randomUUID(), content: 'What do I need to do today?' };store.accept(question);
    const history = store.interpretation.bootstrapHistory(question.commandId);
    assert.ok(history.items.some(item => item.commandId === note.commandId && item.content === note.content), 'The retained owner note must survive an empty optional-history projection.');
    const original = store.knowledge.input(note.commandId)!.source, plan = store.deletionPlan([original.recordId]);store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.ok(!store.interpretation.bootstrapHistory(question.commandId).items.some(item => item.commandId === note.commandId));
  } finally { store.close();await rm(directory, { recursive: true, force: true }); }
});

test('retained conversation appends past twelve turns, rolls over with room to grow and respects erasure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada conversation cache ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  let previous: ReturnType<typeof cacheableConversationMessages> = [], previousCount = 0, rollovers = 0, growingAfterRollover = false;
  const ids: string[] = [];
  try {
    for (let index = 0; index < 30; index++) {
      const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: `Message ${index}. ${'Exact original text. '.repeat(30)}` };
      ids.push(source.commandId); store.accept(source);
      const history = store.interpretation.bootstrapHistory(source.commandId);
      const raw = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'system', content: 'Stable instructions.' }, { role: 'user', content: JSON.stringify({ currentSource: source, history }) }] });
      const fitted = boundConversationContext(raw, 200_000, 2048, { preferredInputTokens: index < 16 ? 24_576 : 4000 });
      const payload = JSON.parse(fitted.messages[1]!.content as string), cached = cacheableConversationMessages(fitted.messages);
      const count = payload.history.items.length;
      if (index === 15) assert.equal(count, 15, 'History does not slide at the old twelve-message page size.');
      if (count > previousCount) {
        assert.deepEqual(cached.slice(0, previous.length - 1), previous.slice(0, -1), 'Earlier exchange messages remain byte-identical while appending.');
        if (rollovers) growingAfterRollover = true;
      } else if (index > 0 && count < previousCount) { rollovers++; assert.equal(count, 4, 'Rollover preserves the recent exchange and leaves room to append.'); }
      assert.equal(JSON.parse(cached.at(-1)!.content as string).currentSource.content, source.content);
      assert.equal(JSON.parse(cached.at(-1)!.content as string).history.items.length, 0, 'History is not duplicated in the volatile envelope.');
      store.interpretation.prepare(source.commandId, fitted);
      store.interpretation.commit(source.commandId, fitted.id, [{ kind: 'reply', text: `Answer ${index}.`, span: { start: 0, end: source.content.length, quote: source.content } }]);
      previous = cached; previousCount = count;
    }
    assert.ok(rollovers > 0); assert.ok(growingAfterRollover);
    const erased = ids.at(-2)!, source = store.knowledge.input(erased)!.source;
    const plan = store.deletionPlan([source.recordId]); store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    const last = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Continue the conversation.' };
    store.accept(last);
    const retained = store.interpretation.bootstrapHistory(last.commandId);
    assert.ok(!retained.items.some(item => item.commandId === erased), 'Cached context cannot revive erased input.');
    assert.ok(retained.retentionEpoch, 'Erasure changes the native cache epoch even for records outside the visible conversation window.');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});

test('OpenRouter receives a stable session hint and retains reported cache reads and writes', async () => {
  const adapter = new OpenRouter(async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    assert.equal(request.session_id, 'conversation-main'); assert.equal(request.max_tokens, undefined);
    return new Response(`data: ${JSON.stringify({ id: 'cache-fixture', choices: [{ index: 0, delta: { content: 'Answer.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5000, completion_tokens: 8, cost: 0.001, prompt_tokens_details: { cached_tokens: 4096, cache_write_tokens: 904 } } })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const events = [];
  for await (const event of adapter.chat({ model: 'fixture/model', provider: {}, sessionId: 'conversation-main', messages: [{ role: 'user', content: 'Hello.' }] }, 'fixture-key', new AbortController().signal)) events.push(event);
  const usage = events.find(event => event.kind === 'usage');
  assert.equal(usage?.kind === 'usage' && usage.usage.cachedInputTokens, 4096);
  assert.equal(usage?.kind === 'usage' && usage.usage.cacheWriteInputTokens, 904);
  const absent = parseUsage({ prompt_tokens: 5, completion_tokens: 1 });
  assert.equal(absent.cachedInputTokens, undefined, 'Missing provider metrics stay unknown.');
  assert.equal(parseUsage({ prompt_tokens_details: { cached_tokens: -1 } }).cachedInputTokens, undefined);
});
