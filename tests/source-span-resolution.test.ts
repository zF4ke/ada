import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseConsequences } from '../packages/protocol/src/interpretation.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';
import { interpretationValidationDiagnostic } from '../apps/server/src/conversation/validation-diagnostic.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('unique verbatim source evidence resolves miscounted UTF-16 offsets without changing the proposal', () => {
  for (const source of ['Keep this note.', 'Guarda café ☕ e música 🎵.']) for (const offset of [-1, 1, 4]) {
    const raw = [{ kind: 'note', meaning: source, span: { start: 0, end: source.length + offset, quote: source } }];
    const before = structuredClone(raw), [resolved] = parseConsequences(raw, source);
    assert.deepEqual(resolved!.span, { start: 0, end: source.length, quote: source }); assert.deepEqual(raw, before);
  }
  const source = 'Before. Exact passage. After.';
  const [resolved] = parseConsequences([{ kind: 'reply', text: 'Noted.', span: { start: 7, end: 20, quote: 'Exact passage.' } }], source);
  assert.deepEqual(resolved!.span, { start: 8, end: 22, quote: 'Exact passage.' });
});
test('absent, ambiguous, malformed and approximate quotations still cannot authorize consequences', () => {
  for (const span of [
    { start: 1, end: 4, quote: 'Again' }, { start: 0, end: 4, quote: 'again' }, { start: -1, end: 5, quote: 'Again' },
    { start: 0, end: 5, quote: '' }, { start: 0.5, end: 5, quote: 'Again' }, { end: 5, quote: 'Again' },
  ]) assert.throws(() => parseConsequences([{ kind: 'start', goal: 'Synthetic work.', span }], 'Again. Again.'), /source evidence/);
  assert.deepEqual(parseConsequences([{ kind: 'reply', text: 'Second occurrence.', span: { start: 7, end: 12, quote: 'Again' } }], 'Again. Again.')[0]!.span,
    { start: 7, end: 12, quote: 'Again' });
});
test('diagnostics do not mistake a clipped JavaScript slice for a valid source range', () => {
  const result = interpretationValidationDiagnostic(new Error('invalid_input'), 'Exact note.', { consequences: [{ kind: 'reply', text: 'Saved.', span: { start: 0, end: 12, quote: 'Exact note.' } }] });
  assert.deepEqual(result.spans, [{ consequenceIndex: 0, exactQuoteFound: true, exactSpan: { start: 0, end: 11 } }]);
});
test('atomic interpretation retains the raw proposal and resolves only current-source knowledge evidence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada source resolution ')), path = join(directory, 'ada.sqlite'), store = new ConversationStore(path);
  try {
    const content = 'Use concise replies.', input = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content };
    store.accept(input);
    const source = store.knowledge.input(input.commandId)!.source;
    const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: interpretationTools });
    store.interpretation.prepare(input.commandId, request);
    const span = { start: 0, end: content.length + 1, quote: content };
    const consequences = [{ kind: 'note', meaning: content, span }], knowledge = [{ consequenceIndex: 0,
      content: { kind: 'statement', mode: 'instruction', text: content, uncertainty: 'asserted', scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } },
      links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from', span }] }];
    const handling = store.interpretation.commit(input.commandId, request.id, consequences, knowledge);
    assert.equal(handling.status, 'handled'); assert.equal(handling.knowledgeIds?.length, 1);
    assert.deepEqual(handling.consequences[0]!.span, { start: 0, end: content.length, quote: content });
    assert.deepEqual(store.knowledge.input(input.commandId)!.interpretations[0]!.links[0]!.span, handling.consequences[0]!.span);
    const db = openDatabase(path, { readonly: true });
    try { assert.deepEqual(JSON.parse((db.prepare('SELECT proposal FROM interpretation_attempt WHERE attempt_id=?').get(request.id) as { proposal: string }).proposal), { consequences, knowledge }); }
    finally { db.close(); }
    assert.deepEqual(store.interpretation.commit(input.commandId, request.id, consequences, knowledge), handling, 'An identical delivery must remain idempotent.');
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});
test('a miscounted unique quote finishes in one model call without a correction turn', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada source resolution intake ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const content = 'Guarda café ☕ e música 🎵.', source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content };
  let calls = 0;
  const interpreter = new ConversationInterpreter(persistence, {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }), async attempt() { return undefined; },
    async invoke(raw: unknown): Promise<ModelAttempt> {
      calls++; assert.equal(calls, 1, 'Exact quoted evidence must not need another inference just to count characters.');
      const request = parseModelRequest(raw), context = JSON.parse(String(request.messages[1]!.content));
      assert.equal(context.currentSource.utf16Length, content.length);
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: content, span: { start: 0, end: content.length + 4, quote: content } }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', tools: [tool],
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, continuation: { role: 'assistant', content: null,
          tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  }, { async refresh() {} });
  try {
    await persistence.accept(source); interpreter.kick(); const deadline = Date.now() + 5000;
    while ((await persistence.interpretation('get', source.commandId))?.status !== 'handled') { assert.ok(Date.now() < deadline); await new Promise(done => setTimeout(done, 10)); }
    assert.equal(calls, 1); assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 1);
    assert.equal((await persistence.interpretation('get', source.commandId))?.consequences[0]!.span.end, content.length);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
