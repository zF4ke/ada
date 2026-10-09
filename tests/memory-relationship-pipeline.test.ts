import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { KnowledgeOffer } from '../packages/protocol/src/activation.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

type Invocation = { id: string; model: string; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' };
const selectedModel = 'memory-relationship-fixture';

test('automatic review retains an evidenced contextual relationship through native tools and presents its graph after restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada relationship pipeline '));
  let persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const calls: string[] = [], faults: unknown[] = [], attempts = new Map<string, ModelAttempt>();
  const sources: KnowledgeRevision[] = [];
  let writeReceipt = '';
  const models = {
    async invoke(request: Invocation): Promise<ModelAttempt> {
      assert.equal(request.model, selectedModel, 'Review must keep its selected fake route without another model.');
      assert.equal(request.toolChoice, 'required');
      const offered = request.tools!.map(tool => tool.function.name);
      assert.ok(offered.every(name => ['read_task_history', 'compact_task_context', 'finish_task', 'inspect_knowledge_processing',
        'inspect_knowledge_evidence', 'inspect_task_experience', 'select_knowledge', 'search_knowledge', 'inspect_knowledge',
        'revise_knowledge', 'consolidate_knowledge', 'report_memory_insight'].includes(name)), 'Review cannot offer owner action tools.');
      const context = JSON.parse(request.messages.at(-1)!.content as string) as {
        knowledge: { knowledgeOffer?: KnowledgeOffer; activation?: { records: KnowledgeRevision[] } };
      };
      const receipts = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
      const saved = receipts.find(value => value.operationId && value.outcome === 'succeeded' && value.result?.records?.length === 1);
      if (saved) { assert.equal(saved.outcome, 'succeeded'); writeReceipt = saved.operationId; }
      const offer = context.knowledge.knowledgeOffer;
      let name: string, args: Record<string, unknown>;
      if (offer) {
        name = 'select_knowledge';
        args = { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({
          recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Inspect the same report workflow and its original evidence.' })),
          exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Relevant report evidence.' })), gaps: [] };
      } else if (writeReceipt) {
        name = 'finish_task'; args = { outcome: 'completed', summary: 'Retained the contextual comparison preference with exact evidence.', files: [], evidence: [writeReceipt] };
      } else {
        assert.ok(sources.every(source => context.knowledge.activation!.records.some(record => record.revisionId === source.revisionId)));
        name = 'revise_knowledge';
        args = { changes: [{ content: { kind: 'relationship', relation: 'comparison preference for this report',
          description: 'The owner uses compact side-by-side tables to compare monthly totals in this report.', state: 'supported',
          scope: { mode: 'contextual', basis: 'explicit', description: 'The monthly report only.', entities: ['monthly report'] } },
          links: sources.flatMap(source => {
            assert.equal(source.content.kind, 'source');
            if (source.content.kind !== 'source') throw new Error('Expected original evidence.');
            return [{ role: 'participant', recordId: source.recordId, revisionId: source.revisionId },
              { role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId,
                span: { start: 0, end: source.content.text.length, quote: source.content.text } }];
          }) }] };
      }
      assert.ok(offered.includes(name)); calls.push(name); assert.ok(calls.length <= 6, 'The scripted review must terminate within its bounded workflow.');
      const tool = { id: randomUUID(), name, arguments: args };
      const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 100, outputTokens: 50, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
      attempts.set(request.id, result); return result;
    },
    async attempt(id: string) { return attempts.get(id); }, cancel() {}, async contextWindow() { return undefined; },
  };
  const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')));
  const work = new WorkCoordinator(persistence, models, tools, 1, () => 1);
  work.on('fault', error => faults.push(error)); await work.initialize();
  try {
    for (const text of ['For this monthly report I compare totals in compact tables.', 'Use side-by-side tables in that report so I can compare each month.'])
      sources.push(await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } }));
    const review = (await persistence.reviews('schedule', selectedModel))!;
    assert.equal(review.purpose, 'memory-review'); await work.refresh();
    const deadline = Date.now() + 7000;
    while ((await persistence.work('task', review.id))?.status !== 'completed') {
      assert.ok(Date.now() < deadline, `Review did not finish: ${JSON.stringify(await persistence.work('task', review.id))}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(faults, []); assert.ok(writeReceipt);
    const observations = await persistence.work('attempts', review.id);
    assert.ok(observations.every(attempt => ['model', 'revise_knowledge', 'finish_task'].includes(attempt.adapter)));
    assert.equal(observations.filter(attempt => attempt.adapter === 'revise_knowledge' && attempt.outcome === 'succeeded').length, 1);
    assert.deepEqual((await persistence.snapshot()).tasks, [], 'Automatic review does not create an owner task.');
    await work.close(); await persistence.close();
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const graph = await persistence.knowledge('graphSearch', '', 0, 'relationship');
    assert.equal(graph.records.length, 1); assert.equal(graph.records[0]!.label, 'comparison preference for this report');
    const relation = (await persistence.knowledge('inspect', graph.records[0]!.recordId))!;
    assert.equal(relation.links.filter(link => link.role === 'participant').length, 2);
    assert.deepEqual(relation.links.filter(link => link.role === 'derived_from').map(link => link.revisionId).sort(), sources.map(source => source.revisionId).sort());
    for (const source of sources) {
      if (source.content.kind !== 'source') throw new Error('Expected original evidence.');
      assert.deepEqual(relation.links.find(link => link.role === 'derived_from' && link.recordId === source.recordId)?.span,
        { start: 0, end: source.content.text.length, quote: source.content.text });
    }
    const neighborhood = (await persistence.knowledge('neighborhood', relation.recordId))!;
    assert.equal(neighborhood.focus.kind, 'relationship'); assert.equal(neighborhood.nodes.length, 3);
    assert.equal(neighborhood.edges.filter(edge => edge.role === 'participant').length, 2);
    for (const source of sources) {
      const incoming = (await persistence.knowledge('neighborhood', source.recordId))!;
      assert.ok(incoming.nodes.some(node => node.revisionId === relation.revisionId));
      assert.ok(incoming.edges.some(edge => edge.role === 'participant' && edge.from === relation.revisionId && edge.to === source.revisionId));
      assert.equal((await persistence.knowledge('inspect', source.recordId))?.revisionId, source.revisionId, 'Original evidence remains unchanged.');
    }
  } finally { await work.close(); await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
