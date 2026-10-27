import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStore } from '../apps/server/src/store.ts';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import { knowledgeTools } from '../apps/server/src/knowledge/tools.ts';
import { historyTool } from '../apps/server/src/work/history.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

async function fixture(run: (store: ConversationStore) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada inspection batch '));
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  try { run(store); } finally {
    store.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada inspection batch '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function batch(store: ConversationStore, length: number, scopeDescription = 'Parser text can omit visual layout.') {
  const values = Array.from({ length: 8 }, (_, index) => {
    const text = `Evidence ${index}. ` + 'Progressive source text 🧠. '.repeat(length).slice(0, length);
    const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text } });
    const record = index % 2 ? store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text, uncertainty: 'tentative', scope: { mode: 'contextual', basis: 'inferred', description: scopeDescription, entities: [source.recordId] } },
      links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }],
    }] })[0]! : source;
    return store.knowledge.inspectPassage(record.recordId, record.revisionId, 0, text.length)!;
  });
  const messages: ChatMessage[] = [{ role: 'system', content: 'Inspect independent evidence. '.repeat(30) }, { role: 'user', content: 'Compare the supplied original sources and qualified parser text.' },
    { role: 'assistant', content: null, tool_calls: values.map((value, index) => ({ id: `read-${index}`, type: 'function', function: {
      name: 'inspect_knowledge', arguments: JSON.stringify({ recordId: value.recordId, revisionId: value.revisionId, start: 0 }) } })) },
    ...values.map((value, index): ChatMessage => ({ role: 'tool', tool_call_id: `read-${index}`, content: JSON.stringify(value) }))];
  return { request: { messages, tools: [knowledgeTools.find(tool => tool.function.name === 'inspect_knowledge')!, historyTool] }, values };
}

for (const contextLength of [undefined, 32768]) test(`eight fresh inspections share a bounded model preview with ${contextLength ?? 'unknown'} capacity`, async () => {
  await fixture(store => {
    const { request, values } = batch(store, 20000), canonical = JSON.stringify(request);
    const fitted = fitTaskContext(request, contextLength ? { contextLength } : undefined);
    const delivered = fitted.messages.filter(message => message.role === 'tool');
    assert.equal(delivered.length, 8);
    assert.ok(delivered.reduce((total, message) => total + Buffer.byteLength(String(message.content)), 0) <= (contextLength ? 24 : 32) * 1024);
    for (const [index, message] of delivered.entries()) {
      const value = JSON.parse(String(message.content)), original = values[index]!;
      assert.ok('passages' in original);
      assert.equal(message.tool_call_id, `read-${index}`);
      assert.equal(value.recordId, original.recordId); assert.equal(value.revisionId, original.revisionId);
      assert.equal(value.kind, original.kind); assert.equal(value.origin, original.origin);
      assert.equal(value.content.kind, original.content.kind);
      if (original.content.kind === 'statement') {
        assert.equal(value.content.mode, original.content.mode); assert.equal(value.content.uncertainty, original.content.uncertainty);
        assert.deepEqual(value.content.scope, original.content.scope);
      }
      assert.equal(value.passages[0].start, 0); assert.ok(value.passages[0].end > 0);
      assert.equal(value.passages[0].nextOffset, value.passages[0].end);
      assert.equal(value.passages[0].totalLength, original.passages![0]!.totalLength);
      assert.equal(value.passages[0].text, original.passages![0]!.text.slice(0, value.passages[0].end));
      assert.ok(!/[\uD800-\uDBFF]$/.test(value.passages[0].text));
      if ('textHash' in original) assert.equal(value.textHash, original.textHash);
      assert.deepEqual(value.content, original.content);
      assert.match(value.retrieval, /exact recordId/);
    }
    assert.equal(JSON.stringify(request), canonical, 'Canonical stored results remain exact.');
    assert.equal(JSON.stringify(fitTaskContext(fitted, contextLength ? { contextLength } : undefined)), JSON.stringify(fitted), 'Repeated fitting preserves the preview.');
  });
});

test('a capable model keeps full independent pages when their aggregate fits, and single reads are unchanged', async () => {
  await fixture(store => {
    const { request } = batch(store, 4000);
    const fitted = fitTaskContext(request, { contextLength: 1048576 });
    assert.deepEqual(fitted.messages, request.messages);
    const call = request.messages[2]!;
    const single = { ...request, messages: [...request.messages.slice(0, 2), { ...call, tool_calls: call.tool_calls!.slice(0, 1) }, request.messages[3]!] };
    assert.deepEqual(fitTaskContext(single, { contextLength: 32768 }).messages, single.messages);
  });
});

test('fixed tool schemas and owner goal leave room for all eight inspection identities at 32k capacity', async () => {
  await fixture(store => {
    const { request } = batch(store, 20000);
    request.messages[1] = { ...request.messages[1]!, content: 'Owner request with fixed requirements. '.repeat(410) };
    request.tools = request.tools.map((tool, index) => index ? tool : { ...tool, function: { ...tool.function, description: 'Required tool schema explanation. '.repeat(410) } });
    const canonical = JSON.stringify(request), fitted = fitTaskContext(request, { contextLength: 32768 });
    assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= 49152);
    const results = fitted.messages.filter(message => message.role === 'tool');
    assert.equal(results.length, 8);
    for (const [index, result] of results.entries()) {
      const value = JSON.parse(String(result.content)), original = JSON.parse(String(request.messages[index + 3]!.content));
      assert.equal(result.tool_call_id, `read-${index}`);
      assert.equal(value.recordId, original.recordId); assert.equal(value.revisionId, original.revisionId);
      assert.equal(value.kind, original.kind); assert.equal(value.origin, original.origin);
      if (value.inspectionOmitted) {
        assert.match(value.error, /No evidence text was delivered/); assert.equal(value.retrieval.tool, 'inspect_knowledge');
        assert.equal(value.retrieval.start, 0); assert.equal(value.qualificationsOmitted, true);
      } else {
        assert.ok(value.passages[0].text.length > 0); assert.equal(value.nextOffset, value.passages[0].end);
        assert.deepEqual(value.content, original.content);
      }
    }
    assert.equal(JSON.stringify(request), canonical);
    assert.deepEqual(fitted.tools, request.tools); assert.deepEqual(fitted.messages.slice(0, 3), request.messages.slice(0, 3));
  });
});

test('irreducible record qualifications produce per-item narrowing receipts without inventing evidence', async () => {
  await fixture(store => {
    const { request } = batch(store, 20000, 'Recorded contextual qualification. '.repeat(400));
    const canonical = JSON.stringify(request), fitted = fitTaskContext(request, { contextLength: 32768 });
    const results = fitted.messages.filter(message => message.role === 'tool');
    let omitted = 0;
    for (const [index, result] of results.entries()) {
      const value = JSON.parse(String(result.content)), original = JSON.parse(String(request.messages[index + 3]!.content));
      assert.equal(value.recordId, original.recordId); assert.equal(value.revisionId, original.revisionId);
      if (value.inspectionOmitted) {
        omitted++;
        assert.equal(value.kind, 'statement'); assert.equal(value.qualificationsOmitted, true);
        assert.match(value.error, /No evidence text was delivered/); assert.equal(value.passages, undefined);
        assert.deepEqual(value.retrieval, { tool: 'inspect_knowledge', recordId: original.recordId, revisionId: original.revisionId, start: 0 });
      } else assert.deepEqual(value.content, original.content);
    }
    assert.equal(omitted, 4);
    assert.equal(JSON.stringify(request), canonical);
    assert.equal(JSON.stringify(fitTaskContext(fitted, { contextLength: 32768 })), JSON.stringify(fitted));
  });
});
