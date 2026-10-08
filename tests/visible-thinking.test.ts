import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { appendThinking, visibleThinking, visibleThinkingPolicy } from '../apps/server/src/models/visible-thinking.ts';
import { progressStream } from '../apps/server/src/models/progress-stream.ts';
import { AttemptProgress } from '../apps/server/src/models/attempt-progress.ts';
import { InterpretationProgress } from '../apps/server/src/conversation/progress.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { InterpretationJob } from '../apps/server/src/conversation/store.ts';

test('only documented plaintext reasoning and summaries reach visible thinking', () => {
  const details = [
    { type: 'reasoning.encrypted', data: 'opaque-secret', signature: 'signature-secret' },
    { type: 'reasoning.text', text: 'Visible text', signature: 'signature-secret' },
    { type: 'reasoning.summary', summary: 'Visible summary', data: 'opaque-secret' },
    { type: 'unknown', text: 'unknown-secret' },
  ];
  assert.deepEqual(visibleThinking({ reasoning_details: details }), { text: 'Visible textVisible summary', kind: 'reasoning' });
  assert.equal(visibleThinking({ reasoning_details: [details[0]] }), undefined);
  assert.deepEqual(visibleThinking({ reasoning: 'Same text', reasoning_details: [{ type: 'reasoning.text', text: 'Same text' }] }), { text: 'Same text', kind: 'reasoning' });
  assert.equal(visibleThinking({ reasoning_content: 'Local text' }), undefined);
  assert.deepEqual(visibleThinking({ reasoning_content: 'Local text' }, true), { text: 'Local text', kind: 'reasoning' });
});

test('display trace marks truncation without changing native continuation', async () => {
  const details = [{ type: 'reasoning.encrypted', data: 'opaque-secret' }, { type: 'reasoning.text', text: 'Visible', signature: 'signature-secret' }];
  const frames = [
    { id: 'fixture', choices: [{ index: 0, delta: { reasoning_details: details }, finish_reason: null }] },
    { id: 'fixture', choices: [{ index: 0, delta: { content: 'Answer' }, finish_reason: 'stop' }] },
  ];
  const adapter = new OpenRouter(async () => new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
  const events = [];
  for await (const event of adapter.chat({ model: 'fixture', messages: [{ role: 'user', content: 'Hello' }], provider: {} }, 'fixture', new AbortController().signal)) events.push(event);
  assert.deepEqual(events.find(event => event.kind === 'thinking'), { kind: 'thinking', text: 'Visible', thinkingKind: 'reasoning' });
  const result = events.at(-1); assert.equal(result?.kind, 'result');
  if (result?.kind === 'result') assert.deepEqual(result.continuation.reasoning_details, details);
  const trace = appendThinking(undefined, { text: 'x'.repeat(visibleThinkingPolicy.maximumCharacters + 1), kind: 'summary' });
  assert.equal(trace.text.length, visibleThinkingPolicy.maximumCharacters); assert.equal(trace.truncated, true);
});

test('callback thinking continues after the first reasoning phase and coalesces fragments', async () => {
  const stream = progressStream(async report => {
    report('reasoning', { text: 'First ', kind: 'summary' });
    report('reasoning', { text: 'second', kind: 'summary' });
    return 42;
  });
  assert.deepEqual((await stream.next()).value, { kind: 'progress', phase: 'reasoning' });
  assert.deepEqual((await stream.next()).value, { kind: 'thinking', text: 'First second', thinkingKind: 'summary' });
  assert.deepEqual(await stream.next(), { done: true, value: 42 });
});

test('first visible thinking publishes immediately while later fragments stay coalesced', () => {
  const attempt: ModelAttempt = { id: 'fixture', model: 'fixture', startedAt: new Date().toISOString(), status: 'running', text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' } };
  const progress = new AttemptProgress(attempt, () => 1000);
  assert.equal(progress.observe({ kind: 'progress', phase: 'reasoning' }), true);
  assert.equal(progress.observe({ kind: 'thinking', text: 'First', thinkingKind: 'summary' }), true);
  assert.equal(progress.observe({ kind: 'thinking', text: 'Second', thinkingKind: 'summary' }), false);
});

test('active conversation thinking is scoped by attempt and retains retry explanation', async () => {
  const progress = new InterpretationProgress();
  const job: InterpretationJob = { commandId: 'command', content: 'Hello', receivedAt: new Date().toISOString(), sourceRevisionId: 'revision', targetId: null, attemptId: 'attempt', attemptNumber: 2, request: null, retryAt: new Date().toISOString() };
  progress.stage(job, 'validating');
  const attempt: ModelAttempt = { id: 'attempt', model: 'fixture', startedAt: new Date().toISOString(), status: 'running', text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' }, thinking: { text: 'Visible', kind: 'summary' }, progress: { phase: 'reasoning', updatedAt: new Date().toISOString() } };
  const [item] = await progress.read(async id => { assert.equal(id, 'attempt'); return attempt; });
  assert.equal(item?.phase, 'validating'); assert.deepEqual(item?.thinking, attempt.thinking);
  job.request = { id: 'request', model: 'fixture', messages: [], tools: [], retryReason: 'correction' };
  progress.stage(job, 'retrying');
  const [retry] = await progress.read(async () => attempt);
  assert.equal(retry?.retryReason, 'correction'); assert.equal(retry?.phase, 'retrying');
  progress.stage(job, 'waiting');
  assert.equal((await progress.read(async () => attempt))[0]?.retryReason, 'correction');
  progress.clear('command'); assert.deepEqual(await progress.read(async () => attempt), []);
});
