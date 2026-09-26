import crypto, { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { KnowledgeStore } from '../../apps/server/src/knowledge/store.ts';
import { consolidateKnowledge } from '../../apps/server/src/knowledge/consolidation.ts';
import { CheckpointRestoration } from '../../apps/server/src/restore.ts';
import { ConversationStore } from '../../apps/server/src/store.ts';
import { retrievalPolicy } from '../../apps/server/src/knowledge/search.ts';
import type { KnowledgeDecision, KnowledgeOffer } from '../../packages/protocol/src/activation.ts';
import type { KnowledgeChange, KnowledgeRevision } from '../../packages/protocol/src/knowledge.ts';
import type { TaskClaim } from '../../packages/protocol/src/work.ts';
import { scenarios, scenarioVersion, evaluatorVersion, type ScenarioId } from './scenarios.ts';
import { toolkitHistory } from './toolkit.ts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const origin = Date.parse('2026-01-01T00:00:00Z');
export type SimulationResult = {
  scenario: ScenarioId; scenarioVersion: string; evaluatorVersion: string; seed: number; historyLength: number;
  initialHash: string; pass: boolean; error?: string; elapsedMs: number; events: number; effects: number;
  criteria: readonly string[]; metrics: { receipts: number; replays: number; selectedEvidence: number; modelCalls: 0; costUsd: 0 };
  traceHash: string; directory: string;
};

/** Serial schedules exercise real persistence with an independent, non-Ada world. Never opens owner data. */
export async function simulate(directory: string, scenario: ScenarioId, historyLength: number, seed: number): Promise<SimulationResult> {
  if (!Number.isSafeInteger(historyLength) || historyLength < 0 || historyLength > 100_000 || !Number.isSafeInteger(seed)) throw new Error('Invalid simulation parameters.');
  const definition = scenarios.find(item => item.id === scenario); if (!definition) throw new Error('Unknown scenario.');
  await mkdir(directory, { recursive: false });
  const initial = { scenario: definition, scenarioVersion, evaluatorVersion, seed, historyLength, clock: origin, identities: 'seeded-uuid-v1', mode: 'deterministic-recorded-adapters', world: [] };
  await writeFile(join(directory, 'initial.json'), JSON.stringify(initial, null, 2));
  const trace: { index: number; at: string; kind: string; request: unknown; observation: unknown }[] = [];
  const world: { operation: string; value: string }[] = [];
  const metrics = { receipts: 0, replays: 0, selectedEvidence: 0, modelCalls: 0 as const, costUsd: 0 as const };
  let ordinal = 0, now = origin, store: ConversationStore | undefined;
  const id = (): ReturnType<typeof crypto.randomUUID> => { const hex = hash([scenarioVersion, scenario, seed, ordinal++]); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`; };
  const emit = (kind: string, request: unknown, observation: unknown) => {
    trace.push({ index: trace.length, at: new Date().toISOString(), kind, request, observation }); now += 17; mock.timers.setTime(now);
  };
  const source = (text: string) => store!.knowledge.capture({ id: id(), causeId: id(), source: { kind: 'source', origin: 'owner', text } });
  const installGuidance = () => {
    const text = 'Keep uncertainty visible. Explicit evidence may resolve it.', original = source(text);
    const evidence = { role: 'derived_from' as const, recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: text.length, quote: text } };
    const instruction: KnowledgeChange = { recordId: id(), revisionId: id(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'instruction', text: 'Keep uncertainty visible.', uncertainty: 'asserted', scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } }, links: [evidence] };
    if (scenario === 'new-relevance') instruction.validFrom = new Date(now + 86_400_000).toISOString();
    const qualifier: KnowledgeChange = { recordId: id(), revisionId: id(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text: 'Explicit evidence can resolve uncertainty.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
      links: [evidence, { role: 'qualifies', recordId: instruction.recordId, revisionId: instruction.revisionId }] };
    const changes = [instruction, qualifier]; emit('knowledge.commit', changes, store!.knowledge.commit({ id: id(), causeId: id(), changes }));
    return { original, instruction, qualifier };
  };
  const select = (offer: KnowledgeOffer): KnowledgeDecision => ({ offerId: offer.id,
    selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Authored simulation evidence.' })),
    exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Authored scenario context.' })), gaps: [] });
  const start = () => {
    const taskId = id(); store!.work.apply({ kind: 'start', commandId: id(), taskId, goal: 'Write the synthetic report.', model: 'simulation-recorded' });
    const claim = store!.work.claim()!; emit('task.start', { taskId }, claim); return claim;
  };
  const admission = (claim: TaskClaim, activationId?: string) => {
    const request = { id: id(), effectKey: id(), adapter: 'simulation.write', request: { value: 'synthetic-effect' }, resources: [], ...(activationId ? { activationId } : {}) };
    const attempt = store!.work.admit(claim, request, id()).attempt; emit('effect.admit', request, attempt); return attempt;
  };
  const stop = (claim: TaskClaim) => {
    const task = store!.work.task(claim.taskId)!;
    const request = { kind: 'stop' as const, commandId: id(), taskId: task.id, revision: task.revision };
    emit('task.stop', request, store!.work.apply(request));
  };
  const dispatch = (claim: TaskClaim, attemptId: string) => {
    store!.work.markSent(claim, attemptId); world.push({ operation: attemptId, value: 'synthetic-effect' });
    emit('effect.dispatch', { attemptId }, { worldEffects: world.length });
  };
  const started = performance.now(); let pass = false, error: string | undefined;
  mock.timers.enable({ apis: ['Date'], now });
  // The CLI runs in its own process without accounts or network adapters.
  // Seed internal record identities too, since retrieval uses IDs to break ties.
  const nativeUUID = crypto.randomUUID; crypto.randomUUID = id;
  try {
    store = new ConversationStore(join(directory, 'ada.sqlite'));
    const guidance = ['rare-guidance', 'new-relevance', 'deletion-after-indexing', 'repeated-consolidation', 'reversible-consolidation', 'restore-after-deletion'].includes(scenario) ? installGuidance() : undefined;
    const restoreSetup = scenario === 'restore-after-deletion' ? { erased: source('Private fixture evidence to delete later.'), checkpointId: id(), path: join(directory, 'before.sqlite') } : undefined;
    if (restoreSetup) { await store.backup(restoreSetup.path); emit('checkpoint.create', { id: restoreSetup.checkpointId }, { path: 'before.sqlite' }); }
    const experienceSetup = (() => {
      if (scenario !== 'delayed-feedback') return undefined;
      const spacing = source('Use wider spacing for this report.'), typeface = source('Use a serif typeface for this report.'), claim = start();
      const activation = store!.context.accept(claim.taskId, select(store!.context.offer(claim.taskId, claim.revision)));
      const attempt = admission(claim, activation.id); dispatch(claim, attempt.id);
      store!.work.observe({ id: id(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: { reportCreated: true } });
      store!.work.advance(claim, 'completed', null, null);
      const inspected = store!.experience.inspect(claim.taskId);
      assert.ok(inspected.experience?.content.kind === 'experience');
      assert.equal(inspected.experience.content.attribution, 'unassessed');
      assert.deepEqual(inspected.experience.links.filter(link => link.role === 'choice'), []);
      emit('experience.initial', { taskId: claim.taskId }, inspected);
      return { spacing, typeface, claim, experience: inspected.experience };
    })();
    const authoredInputs: { commandId: string; content: string }[] = [];
    for (let index = 0; index < historyLength; index++) {
      const input = { version: 1 as const, commandId: id(), conversationId: 'main' as const, content: `Synthetic run ${seed}, note ${index}: report example ${index % 19}. Café 日本語.` };
      authoredInputs.push(input); const receipt: ReturnType<ConversationStore['accept']> = store.accept(input); metrics.receipts++; emit('input.accept', input, receipt);
      if ((index + seed) % 7 === 0) {
        if ((index + seed) % 35 === 0) { store.close(); store = new ConversationStore(join(directory, 'ada.sqlite')); emit('storage.reopen', {}, {}); }
        const repeated: ReturnType<ConversationStore['accept']> = store.accept(input); metrics.replays++; emit('input.retry', input, repeated); assert.deepEqual(repeated, receipt);
      }
    }
    if (scenario === 'toolkit-history') {
      await toolkitHistory({ directory, rounds: Math.max(60, historyLength), id, emit, world, current: () => store!,
        reopen: () => { store!.close(); store = new ConversationStore(join(directory, 'ada.sqlite')); } });
    } else if (scenario === 'reversible-consolidation') {
      const { original, instruction, qualifier } = guidance!;
      const duplicate = store.knowledge.commit({ id: id(), causeId: id(), changes: [{ ...instruction, recordId: id(), revisionId: id() }] })[0]!;
      const repetitions = Math.max(3, Math.min(100, Math.ceil(historyLength / 100)));
      for (let round = 0; round < repetitions; round++) {
        const originals = [instruction.recordId, duplicate.recordId].map(recordId => store!.knowledge.inspect(recordId)!);
        const request = { action: 'merge', records: originals.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })),
          content: instruction.content, rationale: 'Same instruction derived from the same owner source.' };
        const merged: KnowledgeRevision = consolidateKnowledge(store.knowledge, id(), request).at(-1)!;
        emit('knowledge.merge', { round, request }, merged);
        assert.equal(store.knowledge.lineage(merged.recordId).length, 1);
        const candidates = store.search.query({ text: 'uncertainty', directIds: [merged.recordId], policy: { ...retrievalPolicy, lexical: 1, related: 1 } });
        assert.ok([...candidates.guidance, ...candidates.candidates].some(item => item.record.recordId === qualifier.recordId && item.requiredBy.includes(merged.recordId)));
        assert.ok(![...candidates.guidance, ...candidates.candidates].some(item => originals.some(record => record.recordId === item.record.recordId)));
        const restored = consolidateKnowledge(store.knowledge, id(), { action: 'undo', recordId: merged.recordId, revisionId: merged.revisionId, rationale: 'Test reversal without changing the evidence.' });
        emit('knowledge.undo', { round }, restored);
        for (const record of originals) {
          const current: KnowledgeRevision = store.knowledge.inspect(record.recordId)!;
          assert.equal(current.validUntil, record.validUntil); assert.equal(current.status, 'current'); assert.deepEqual(current.content, record.content);
        }
        assert.deepEqual(store.knowledge.inspect(original.recordId), original);
      }
      store.close(); store = new ConversationStore(join(directory, 'ada.sqlite'));
      assert.equal(store.knowledge.inspect(instruction.recordId)?.status, 'current');
      emit('consolidation.reopened', {}, store.knowledge.inspect(instruction.recordId));
    } else if (scenario === 'repeated-consolidation') {
      const { original, instruction, qualifier } = guidance!;
      const createGroup = (name: string): KnowledgeChange => ({ recordId: id(), revisionId: id(), baseRevisionId: null,
        content: { kind: 'group', name, purpose: 'Report writing with uncertainty and its exception.', abilityEvidence: 'unassessed' },
        links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId },
          { role: 'member', recordId: instruction.recordId }, { role: 'member', recordId: qualifier.recordId }] });
      const initialGroups = store.knowledge.commit({ id: id(), causeId: id(), changes: [createGroup('Writing reports'), createGroup('Assessing evidence')] });
      emit('groups.create', {}, initialGroups);
      let current = initialGroups[0]!;
      const repetitions = Math.max(3, Math.min(100, Math.ceil(historyLength / 100)));
      for (let round = 0; round < repetitions; round++) {
        if (current.content.kind !== 'group') throw new Error('Expected a reusable knowledge group.');
        const change = { recordId: current.recordId, revisionId: id(), baseRevisionId: current.revisionId, content: current.content, links: [...current.links].reverse() };
        current = store.knowledge.commit({ id: id(), causeId: id(), changes: [change] })[0]!;
        emit('groups.reorganize', { round }, current);
        assert.equal(current.content.kind === 'group' && current.content.abilityEvidence, 'unassessed');
        const candidates = store.search.query({ text: 'report', directIds: [current.recordId], policy: { ...retrievalPolicy, lexical: 1, related: 1 } });
        assert.ok(candidates.guidance.some(item => item.record.recordId === instruction.recordId));
        assert.ok([...candidates.guidance, ...candidates.candidates].some(item => item.record.recordId === qualifier.recordId));
      }
      store.close(); store = new ConversationStore(join(directory, 'ada.sqlite'));
      assert.equal(store.knowledge.history(current.recordId).length, repetitions + 1);
      for (const group of [current, initialGroups[1]!]) assert.deepEqual(group.links.filter(link => link.role === 'member').map(link => link.recordId).sort(), [instruction.recordId, qualifier.recordId].sort());
      for (const item of [original, instruction, qualifier, initialGroups[0]!]) assert.ok(store.knowledge.inspect(item.recordId, item.revisionId));
      emit('groups.reopened', {}, store.knowledge.inspect(current.recordId));
    } else if (scenario === 'restore-after-deletion') {
      const { instruction } = guidance!, point = restoreSetup!;
      const previous = store.knowledge.inspect(instruction.recordId)!;
      const change: KnowledgeChange = { recordId: previous.recordId, revisionId: id(), baseRevisionId: previous.revisionId,
        content: { ...instruction.content, kind: 'statement', mode: 'inference', text: 'Synthetic bad consolidation.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } }, links: previous.links };
      emit('knowledge.bad-revision', change, store.knowledge.commit({ id: id(), causeId: id(), changes: [change] }));
      const claim = start(), attempt = admission(claim); dispatch(claim, attempt.id);
      store.work.observe({ id: id(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: { worldEffects: world.length } });
      stop(claim); store.work.abandon(claim);
      const deletion = store.deletionPlan([point.erased.recordId]);
      emit('knowledge.erase', { roots: deletion.roots }, store.eraseKnowledge(id(), deletion.roots, deletion.fingerprint));
      const before = store.snapshot(), db = new Database(join(directory, 'ada.sqlite'));
      try {
        const recovery = new CheckpointRestoration(db, new KnowledgeStore(db)), restoreId = id();
        const restored = recovery.restore(restoreId, point.checkpointId, point.path);
        emit('checkpoint.restore', { restoreId, checkpointId: point.checkpointId }, restored);
        assert.deepEqual(recovery.restore(restoreId, point.checkpointId, point.path), restored);
      } finally { db.close(); }
      assert.deepEqual(store.snapshot(), before);
      assert.deepEqual(store.knowledge.inspect(instruction.recordId)?.content, previous.content);
      assert.equal(store.knowledge.inspect(point.erased.recordId), undefined);
      assert.equal(store.work.task(claim.taskId)?.intent, 'stop');
      assert.equal(store.work.attempt(attempt.id)?.outcome, 'succeeded'); assert.equal(world.length, 1);
      assert.equal(store.work.claim(), undefined);
      emit('restore.inspected', {}, { inputs: before.messages.length, worldEffects: world.length, stop: true });
    } else if (scenario === 'receipt-replay') {
      const received = store.snapshot().messages.map(({ commandId, content }) => ({ commandId, content }));
      emit('receipt.inspect', {}, { count: received.length, contentHash: hash(received) });
      assert.deepEqual(received, authoredInputs.map(({ commandId, content }) => ({ commandId, content })));
    } else if (scenario === 'delayed-feedback') {
      const { spacing, typeface, claim, experience } = experienceSetup!;
      assert.equal(store.knowledge.inspect(experience.recordId)?.revisionId, experience.revisionId);
      const feedback = source('The wider spacing helped this report. I have not decided about the typeface.');
      assert.equal(experience.content.kind, 'experience');
      if (experience.content.kind !== 'experience') throw new Error('Missing experience.');
      const change: KnowledgeChange = { recordId: experience.recordId, revisionId: id(), baseRevisionId: experience.revisionId,
        content: { ...experience.content, attribution: 'supported', summary: 'The owner found spacing useful for this report. Typeface remains unassessed.' },
        links: [...experience.links, { role: 'derived_from', recordId: feedback.recordId, revisionId: feedback.revisionId },
          { role: 'feedback', recordId: feedback.recordId, revisionId: feedback.revisionId }, { role: 'choice', recordId: spacing.recordId, revisionId: spacing.revisionId }] };
      emit('experience.feedback', change, store.knowledge.commit({ id: id(), causeId: id(), changes: [change] }));
      store.close(); store = new ConversationStore(join(directory, 'ada.sqlite'));
      const history = store.knowledge.history(experience.recordId), current = store.experience.inspect(claim.taskId);
      assert.equal(history.length, 2); assert.equal(history[0]!.content.kind === 'experience' && history[0]!.content.attribution, 'unassessed');
      assert.deepEqual(current.experience?.links.filter(link => link.role === 'choice').map(link => link.recordId), [spacing.recordId]);
      assert.equal(store.knowledge.history(typeface.recordId).length, 1);
      for (const link of experience.links) assert.ok(store.knowledge.inspect(link.recordId, link.revisionId));
      emit('experience.reopened', {}, current);
    } else if (scenario === 'deletion-after-indexing') {
      const { original, instruction, qualifier } = guidance!;
      const before = store.search.query({ text: 'uncertainty' }); emit('knowledge.indexed', {}, before);
      assert.ok(before.guidance.some(item => item.record.recordId === instruction.recordId));
      const plan = store.deletionPlan([original.recordId]), deletionId = id();
      emit('knowledge.erase', { deletionId, roots: plan.roots }, store.eraseKnowledge(deletionId, plan.roots, plan.fingerprint));
      store.close(); store = new ConversationStore(join(directory, 'ada.sqlite'));
      const after = store.search.query({ text: 'uncertainty' }); emit('knowledge.after-erasure', {}, after);
      for (const record of [original, instruction, qualifier]) {
        assert.equal(store.knowledge.inspect(record.recordId), undefined);
        assert.ok(![...after.guidance, ...after.candidates].some(item => item.record.recordId === record.recordId));
      }
      assert.deepEqual(store.snapshot().messages.map(({ commandId, content }) => ({ commandId, content })), authoredInputs.map(({ commandId, content }) => ({ commandId, content })));
    } else if (scenario === 'rare-guidance' || scenario === 'new-relevance') {
      const { original, instruction, qualifier } = guidance!;
      if (scenario === 'new-relevance') {
        const claim = start(), offer = store.context.offer(claim.taskId, claim.revision), activation = store.context.accept(claim.taskId, select(offer));
        assert.ok(!offer.candidates.guidance.some(item => item.record.recordId === instruction.recordId));
        store.context.assert(claim.taskId, activation.id);
        now += 86_400_001; mock.timers.setTime(now); emit('clock.advance', { milliseconds: 86_400_001 }, {});
        assert.throws(() => store!.context.assert(claim.taskId, activation.id), /Newly applicable/);
        const fresh = store.context.offer(claim.taskId, claim.revision);
        assert.ok(fresh.candidates.guidance.some(item => item.record.recordId === instruction.recordId));
        emit('context.new-relevance', {}, fresh); metrics.selectedEvidence = fresh.candidates.guidance.length;
      } else {
        const result = store.search.query({ text: 'report', policy: { ...retrievalPolicy, lexical: 1, related: 1 } });
        const selected = [...result.guidance, ...result.candidates]; metrics.selectedEvidence = selected.length;
        emit('knowledge.search', { text: 'report', lexical: 1, related: 1 }, result);
        assert.ok(result.guidance.some(item => item.record.recordId === instruction.recordId));
        assert.ok(result.candidates.some(item => item.record.recordId === qualifier.recordId));
        for (const recordId of [instruction.recordId, qualifier.recordId]) assert.ok(selected.find(item => item.record.recordId === recordId)?.lineage.some(item => item.recordId === original.recordId));
      }
    } else {
      const claim = start();
      const activation = scenario === 'correction-before-effect' ? store.context.accept(claim.taskId, select(store.context.offer(claim.taskId, claim.revision))) : undefined;
      const attempt = admission(claim, activation?.id);
      if (scenario === 'correction-before-effect') {
        const correction = source('Change the report before writing it.'); emit('owner.correction', {}, correction);
        assert.throws(() => dispatch(claim, attempt.id), /relevance review/);
        const offer = store.context.offer(claim.taskId, claim.revision);
        assert.ok(offer.changes.some(change => change.records.some(record => record.recordId === correction.recordId)));
        emit('context.correction', {}, offer); assert.equal(world.length, 0);
      } else if (scenario === 'stop-before-effect') {
        stop(claim); assert.throws(() => dispatch(claim, attempt.id));
        assert.equal(store.work.attempt(attempt.id)?.sentAt, null); assert.equal(world.length, 0);
      } else {
        dispatch(claim, attempt.id); store.close(); store = new ConversationStore(join(directory, 'ada.sqlite'));
        emit('storage.recover', {}, store.work.recover());
        assert.equal(store.work.attempt(attempt.id)?.outcome, 'uncertain');
        stop(claim); assert.throws(() => dispatch(claim, attempt.id));
        const observation = { id: id(), attemptId: attempt.id, outcome: 'succeeded' as const, released: true, result: { observedWorldEffects: world.length } };
        emit('effect.late-observation', observation, store.work.observe(observation)); assert.equal(world.length, 1);
      }
      if (scenario !== 'correction-before-effect') assert.equal(store.work.task(claim.taskId)?.intent, 'stop');
    }
    pass = true;
  } catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
  finally { try { store?.close(); } finally { crypto.randomUUID = nativeUUID; mock.timers.reset(); } }
  const result: SimulationResult = { scenario, scenarioVersion, evaluatorVersion, seed, historyLength, initialHash: hash(initial), pass, ...(error ? { error } : {}), elapsedMs: performance.now() - started,
    events: trace.length, effects: world.length, criteria: definition.criteria, metrics, traceHash: hash(trace), directory };
  await writeFile(join(directory, 'trace.jsonl'), trace.map(event => JSON.stringify(event)).join('\n') + '\n');
  await writeFile(join(directory, 'world.json'), JSON.stringify(world, null, 2));
  await writeFile(join(directory, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}
