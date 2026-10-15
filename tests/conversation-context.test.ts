import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundConversationContext } from '../apps/server/src/conversation/context.ts';
import { conversationInputBytes } from '../apps/server/src/models/context-budget.ts';
import { fitInterpretationContext, shrinkInterpretationContext } from '../apps/server/src/conversation/context-policy.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { ModelError } from '../apps/server/src/models/json.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';

const tools: ToolSchema[] = [{ type: 'function', function: { name: 'inspect_knowledge', description: 'Read an exact retained revision.', parameters: { type: 'object', properties: { recordId: { type: 'string' } } } } }];

test('the active conversation takes priority over optional memory under the ordinary prompt budget', () => {
  const history = { direction: 'before', nextCursor: null, items: Array.from({ length: 4 }, (_, index) => ({ commandId: `recent-${index}`, sequence: 4 - index, content: `Recent message ${index}. `.repeat(30), handling: { consequences: [{ kind: 'reply', text: `Exact answer ${index}` }] } })) };
  const request = parseModelRequest({ id: '00000000-0000-0000-0000-000000000099', model: 'fixture', tools,
    messages: [{ role: 'system', content: 'Stable instructions. '.repeat(2100) }, { role: 'user', content: JSON.stringify({ currentSource: { content: 'You have my last messages, right?' }, history,
      knowledge: { guidance: Array.from({ length: 10 }, (_, index) => ({ record: { recordId: `guidance-${index}`, content: { kind: 'statement', text: 'Optional retrieved memory. '.repeat(100) } } })), candidates: [] } }) }] });
  const fitted = fitInterpretationContext(request, 400000, 4096);
  const payload = JSON.parse(fitted.messages[1]!.content as string);
  assert.deepEqual(payload.history.items, history.items, 'A larger model must not drop a short current exchange to fit optional memory.');
});
function fixture() {
  const currentSource = { commandId: 'current', content: 'Preserve my complete request.', targetId: 'target', attachments: [{ id: 'attachment', text: 'Complete current attachment.' }] };
  const payload = { currentSource, clock: { now: '2026-10-03' }, history: { direction: 'before', items: Array.from({ length: 12 }, (_, index) => ({ sequence: 100 - index, commandId: `source-${index}`, content: 'history '.repeat(150) })), nextCursor: 88 },
    tasks: [{ id: 'target', revision: 7, goal: 'The target goal', intent: 'run' }, ...Array.from({ length: 15 }, (_, index) => ({ id: `task-${index}`, goal: 'task '.repeat(60) }))],
    knowledge: { memorySequence: 17, coverage: { limited: false }, guidance: [], candidates: Array.from({ length: 16 }, (_, index) => ({ record: { recordId: `record-${index}`, revisionId: `revision-${index}`, content: { text: 'knowledge '.repeat(750) } }, reasons: ['lexical'] })) } };
  return { id: 'request', model: 'local/model', messages: [{ role: 'system' as const, content: 'Exact system instructions.' }, { role: 'user' as const, content: JSON.stringify(payload) }], tools };
}

test('bounds a large conversation projection while preserving mandatory source, target, tools and originals', () => {
  const request = fixture(), original = JSON.stringify(request);
  assert.ok(Buffer.byteLength(original) > 130000);
  const result = boundConversationContext(request, 32768, 2048);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) * .5 <= 32768 * .75);
  assert.equal(JSON.stringify(request), original);
  const before = JSON.parse(request.messages[1]!.content), after = JSON.parse(result.messages[1]!.content as string);
  assert.deepEqual(after.currentSource, before.currentSource);
  assert.deepEqual(result.messages[0], request.messages[0]); assert.deepEqual(result.tools, tools);
  assert.deepEqual(after.tasks.find((task: { id: string }) => task.id === 'target'), before.tasks[0]);
  assert.ok(after.knowledge.candidates.length > 0 && after.knowledge.candidates.length < before.knowledge.candidates.length);
  assert.ok(after.contextOmissions.some((entry: { field: string; count: number; resolver: string }) => entry.field === 'knowledge.candidates' && entry.count > 0 && entry.resolver === 'inspect_knowledge'));
});

test('optional fraction shrinks deterministically and fits small requests without altering them', () => {
  const request = fixture();
  const normal = boundConversationContext(request, 32768, 2048), tighter = boundConversationContext(request, 32768, 2048, { optionalFraction: .25 });
  assert.ok(Buffer.byteLength(JSON.stringify(tighter)) < Buffer.byteLength(JSON.stringify(normal)));
  assert.deepEqual(tighter, boundConversationContext(request, 32768, 2048, { optionalFraction: .25 }));
  assert.deepEqual(boundConversationContext(tighter, 32768, 2048, { optionalFraction: .25 }), tighter);
  const small = { ...request, messages: [{ role: 'user' as const, content: 'Small exact input.' }] };
  assert.equal(boundConversationContext(small, 32768, 2048), small);
  assert.equal(boundConversationContext(request, undefined, 2048), request);
});

test('each model context and output allowance changes the retained input independently', () => {
  const request = fixture();
  const baseline = boundConversationContext(request, 32768, 2048);
  const largerWindow = boundConversationContext(request, 65536, 2048);
  const largerOutput = boundConversationContext(request, 32768, 24576);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  assert.ok(size(largerWindow) > size(baseline), 'A larger model context should retain more evidence.');
  assert.ok(size(largerOutput) < size(baseline), 'Reserved output must reduce available input.');
  assert.ok(size(largerOutput) <= (32768 - 24576 - 1024) * 2);
  for (const projection of [baseline, largerWindow, largerOutput]) {
    assert.deepEqual(JSON.parse(projection.messages[1]!.content as string).currentSource,
      JSON.parse(request.messages[1]!.content).currentSource);
  }
});

test('exhausted output and template reserves reject exact input without losing its source', () => {
  const request = fixture(), original = JSON.stringify(request);
  assert.equal(conversationInputBytes(32768, 31744), 0);
  assert.throws(() => boundConversationContext(request, 32768, 31744),
    (error: unknown) => error instanceof ModelError && error.code === 'input_limit');
  assert.equal(JSON.stringify(request), original);
});

test('provider context rejection permits two smaller projections and then stops', () => {
  const original = parseModelRequest({ ...fixture(), id: '00000000-0000-0000-0000-000000000001' });
  const fitted = fitInterpretationContext(original, 32768, 2048);
  const half = shrinkInterpretationContext(fitted, 32768, 2048);
  assert.ok(half);
  const quarter = shrinkInterpretationContext(half, 32768, 2048);
  assert.ok(quarter);
  assert.ok(Buffer.byteLength(JSON.stringify(half)) < Buffer.byteLength(JSON.stringify(fitted)));
  assert.ok(Buffer.byteLength(JSON.stringify(quarter)) < Buffer.byteLength(JSON.stringify(half)));
  assert.equal(shrinkInterpretationContext(quarter, 32768, 2048), undefined);
  assert.deepEqual(JSON.parse(quarter.messages[1]!.content as string).currentSource,
    JSON.parse(original.messages[1]!.content as string).currentSource);
});

test('a persisted half-budget projection is idempotent and retains the retry marker', () => {
  const request = fixture(), payload = JSON.parse(request.messages[1]!.content);
  payload.contextBudget = { optionalFraction: .5 };
  request.messages[1] = { ...request.messages[1]!, content: JSON.stringify(payload) };
  const result = boundConversationContext(request, 32768, 2048, { optionalFraction: .5 });
  assert.deepEqual(boundConversationContext(result, 32768, 2048, { optionalFraction: .5 }), result);
  assert.deepEqual(JSON.parse(result.messages[1]!.content as string).contextBudget, { optionalFraction: .5, projectedFraction: .5 });
  assert.throws(() => boundConversationContext(request, 32768, 2048, { optionalFraction: NaN }), /finite/);
});

test('never drops images or the latest complete tool-call group and omits earlier groups together', () => {
  const request = fixture();
  const image: ChatMessage = { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] };
  const pair = (id: string, size: number): ChatMessage[] => [{ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'inspect_knowledge', arguments: '{"recordId":"record"}' } }] }, { role: 'tool', tool_call_id: id, content: 'result '.repeat(size) }];
  const latest = pair('latest', 5);
  const expanded = { ...request, messages: [...request.messages, image, ...pair('earlier', 8000), ...latest] };
  const result = boundConversationContext(expanded, 32768, 2048);
  assert.ok(result.messages.includes(image)); assert.deepEqual(result.messages.slice(-2), latest);
  assert.ok(!result.messages.some(message => message.role === 'tool' && message.tool_call_id === 'earlier'));
  assert.ok(!result.messages.some(message => 'tool_calls' in message && message.tool_calls?.some(call => call.id === 'earlier')));
});

test('oversized exact source or latest tool result fails with an actionable input limit', () => {
  const request = fixture(), payload = JSON.parse(request.messages[1]!.content);
  payload.currentSource.content = 'exact source '.repeat(10000);
  assert.throws(() => boundConversationContext({ ...request, messages: [request.messages[0]!, { role: 'user', content: JSON.stringify(payload) }] }, 32768, 2048), (error: unknown) => error instanceof ModelError && error.code === 'input_limit' && /current source|mandatory/i.test(error.message));
  const giantTool: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'latest', type: 'function', function: { name: 'inspect_knowledge', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'latest', content: 'exact result '.repeat(10000) }];
  assert.throws(() => boundConversationContext({ ...request, messages: [...request.messages, ...giantTool] }, 32768, 2048), (error: unknown) => error instanceof ModelError && error.code === 'input_limit');
});

test('incomplete tool-call sequences stay exact rather than acquiring orphan results', () => {
  const request = fixture();
  const incomplete: ChatMessage = { role: 'assistant', content: null, tool_calls: [{ id: 'pending', type: 'function', function: { name: 'inspect_knowledge', arguments: '{}' } }] };
  const result = boundConversationContext({ ...request, messages: [...request.messages, incomplete] }, 32768, 2048);
  assert.deepEqual(result.messages.at(-1), incomplete);
});

test('optional screen history fits a small context without dropping the current screen or owner source', () => {
 const frames=Array.from({length:24},(_,n)=>({presentedAt:new Date(100000+n*1000).toISOString(),latest:n===23}));
 const messages: ChatMessage[]=[{role:'system',content:'Instructions'}, {role:'user',content:JSON.stringify({currentSource:{content:'What did I do while sharing?'},sharedScreenFrame:{status:'attached',frames}})},
  ...frames.map((frame,index):ChatMessage=>({role:'user',content:[{type:'text',text:JSON.stringify({screenFrame:index+1,...frame})},{type:'image_url',image_url:{url:'data:image/jpeg;base64,/9j/2Q==',detail:'high'}}]}))];
 const fitted=boundConversationContext({messages},32768,2048);
 const images=fitted.messages.filter(message=>Array.isArray(message.content));
 assert.ok(images.length>1 && images.length<24);
 assert.equal(JSON.parse((images.at(-1)!.content as {text:string}[])[0]!.text).latest,true);
 const payload=JSON.parse(fitted.messages[1]!.content as string);
 assert.equal(payload.currentSource.content,'What did I do while sharing?');
 assert.equal(payload.sharedScreenFrame.frames.length,images.length);
 assert.ok(payload.contextOmissions.some((item:{field:string})=>item.field==='screenHistory'));
 const smaller=boundConversationContext({messages},32768,2048,{optionalFraction:.25});
 assert.ok(smaller.messages.length<fitted.messages.length);
});
