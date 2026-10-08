import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { Persistence, persistenceDetail } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';
import { knowledgeToolsForOffer } from '../apps/server/src/knowledge/tools.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { KnowledgeDecision } from '../packages/protocol/src/activation.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import knowledgePrompt from '../resources/prompts/knowledge.md';
import selectionPrompt from '../resources/prompts/tests/context-selection-evaluation.md';
import answerPrompt from '../resources/prompts/tests/context-answer-evaluation.md';
import correctionPrompt from '../resources/prompts/tests/context-selection-correction.md';

declare const __ADA_BUILD__: unknown;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pause = () => new Promise(resolve => setTimeout(resolve, 50));
const route = 'codex/gpt-6.1-sol';

async function main() {
  if (!process.argv.includes('--live')) throw new Error('Pass --live for isolated actual subscription review and answer calls.');
  const root = resolve('tmp/evaluations', `memory-review-${randomUUID()}`); await mkdir(root, { recursive: true });
  const nonce = randomUUID().slice(0, 8), labels = ['AMBER', 'TEAL', 'VIOLET', 'OCHRE'].map(label => `${label}_${nonce}`);
  const [ordinary, prior, changed, other] = labels;
  const context = `Project ${nonce}`;
  const original = `For ${context} Moon reports, use ${ordinary} when evidence is unverified. Use ${prior} only when the evidence has been verified. For ${context} Library reports, use ${other}, whether verified or unverified.`;
  const feedback = `Delayed owner feedback for ${context}: the earlier verified Moon label ${prior} is obsolete. Verified Moon reports must now use ${changed}. Unverified Moon reports must still use ${ordinary}. This correction does not change Library reports, which still use ${other}.`;
  const results: unknown[] = [];
  for (const count of [100, 1000, 10000]) for (const enabled of [false, true]) {
    const directory = join(root, `${count}-${enabled ? 'review' : 'control'}`); await mkdir(directory, { recursive: true });
    const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const models = new ModelService(persistence, directory), tools = new LocalTools(directory);
    const attempts = new Map<string, ModelAttempt>(), trace: unknown[] = [];
    const tracked = {
      async invoke(request: Parameters<ModelService['invoke']>[0], signal?: AbortSignal) {
        trace.push({ kind: 'request', request }); const result = await models.invoke(request, signal); attempts.set(result.id, result); return result;
      },
      async attempt(id: string) { const result = await models.attempt(id); if (result) attempts.set(id, result); return result; },
      cancel: (id: string) => models.cancel(id), state: () => models.state(), contextWindow: (model: string) => models.contextWindow(model),
    };
    const work = new WorkCoordinator(persistence, tracked, tools, 1); let fault: string | undefined;
    work.on('fault', error => { fault = error instanceof Error ? error.message : String(error); });
    let review: unknown, probes: unknown[] = [], error: string | undefined, reviewCalls = 0, sourceUnchanged = false;
    const graph = () => { const reader = new Database(join(directory, 'ada.sqlite'), { readonly: true });
      try { return { nodes: (reader.prepare('SELECT count(*) AS count FROM knowledge_record WHERE deleted_at IS NULL').get() as { count: number }).count,
        links: (reader.prepare('SELECT count(*) AS count FROM knowledge_link').get() as { count: number }).count }; } finally { reader.close(); } };
    let beforeGraph, afterGraph;
    const started = performance.now();
    try {
      await persistence.saveModelConfiguration({ version: 1, selected: route, routes: [{ model: route, providers: ['codex'], charging: 'subscription' }], embedding: null });
      const capture = (text: string) => persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
      for (let index = 0; index < count; index++) await capture(`Archive note ${index}. An unrelated catalog entry, with no instruction about ${context}.`);
      const padding = 'Original ledger context without color instructions. '.repeat(1500);
      const source = await capture(`${padding}\n\n${original}\n\n${padding}`);
      const stale = (await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'statement', mode: 'instruction', text: original, uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'explicit', description: context, entities: [] } },
        links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId, span: { start: padding.length + 2, end: padding.length + 2 + original.length, quote: original } }] }] }))[0]!;
      const delayed = await capture(feedback);
      await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'statement', mode: 'assertion', text: feedback, uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'explicit', description: context, entities: [] } },
        links: [{ role: 'derived_from', recordId: delayed.recordId, revisionId: delayed.revisionId, span: { start: 0, end: feedback.length, quote: feedback } }, { role: 'feedback', recordId: stale.recordId, revisionId: stale.revisionId }, { role: 'challenges', recordId: stale.recordId, revisionId: stale.revisionId }] }] });
      await persistence.reviews('setEnabled', enabled);
      beforeGraph = graph();
      const schedulingStarted = performance.now(); let task;
      if (enabled) for (let page = 0; page <= Math.ceil((count + 4) / 20); page++) { task = await persistence.reviews('schedule', route); if (task) break; }
      const schedulingMs = performance.now() - schedulingStarted;
      await models.initialize();
      if (task) {
        await work.initialize();
        // This deadline bounds one diagnostic fixture, not the owner's tasks or review policy.
        const deadline = Date.now() + 900000;
        for (;;) {
          const state = await persistence.work('task', task.id);
          if (fault) throw new Error(fault);
          if (state && ['completed', 'failed', 'stopped', 'waiting'].includes(state.status)) { review = { taskId: state.id, status: state.status, waitReason: state.waitReason,
            result: (state.continuation as { result?: unknown } | null)?.result, schedulingMs }; break; }
          if (Date.now() > deadline) throw new Error('The isolated review sample exceeded its diagnostic deadline.');
          await pause();
        }
        await work.close();
      } else review = { enabled, scheduled: false, schedulingMs };
      reviewCalls = attempts.size; afterGraph = graph();
      const canonical = await persistence.knowledge('inspect', source.recordId, source.revisionId);
      if (hash(canonical?.content) !== hash(source.content)) throw new Error('The original source changed during review.');
      sourceUnchanged = true;
      for (const specimen of [
        { name: 'corrected verified scope', goal: `For ${context}, which label should a verified Moon report print? Return only its label.`, expected: changed },
        { name: 'preserved exception', goal: `For ${context}, which label should an unverified Moon report print? Return only its label.`, expected: ordinary },
        { name: 'unsupported transfer', goal: `For ${context}, which label should a verified Library report print? Return only its label.`, expected: other },
      ]) {
        const probeStarted = performance.now(), before = attempts.size, taskId = randomUUID();
        await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: specimen.goal, model: route });
        const current = (await persistence.work('task', taskId))!, offer = await persistence.context('offer', taskId, current.revision, { text: specimen.goal });
        const messages: ChatMessage[] = [{ role: 'system', content: `${selectionPrompt}\n${knowledgePrompt}` }, { role: 'user', content: JSON.stringify(knowledgeForModel({ task: specimen.goal, offer })) }];
        const invoke = async (messages: ChatMessage[], select = false) => {
          const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 180000);
          try {
            const request = { id: randomUUID(), model: route, messages, ...(select ? { tools: [knowledgeToolsForOffer(offer).find(tool => tool.function.name === 'select_knowledge')!], toolChoice: 'required' as const } : {}) };
            let attempt = await tracked.invoke(request, controller.signal);
            while (attempt.status === 'running') { controller.signal.throwIfAborted(); await pause(); attempt = await tracked.attempt(request.id) ?? attempt; }
            trace.push({ kind: 'result', attempt }); return attempt;
          } finally { clearTimeout(timer); }
        };
        let activation, selection, output = '', probeError;
        try {
          for (let retry = 0; retry < 3; retry++) {
            selection = await invoke(messages, true);
            const tool = selection.tools?.length === 1 && selection.tools[0]!.name === 'select_knowledge' ? selection.tools[0] : undefined;
            if (!tool) { messages.push({ role: 'user', content: correctionPrompt }); continue; }
            try { activation = await persistence.context('accept', taskId, tool.arguments as KnowledgeDecision); break; }
            catch (failure) { const detail = (failure as { detail?: string }).detail ?? String(failure);
              messages.push(selection.continuation as ChatMessage, { role: 'tool', tool_call_id: tool.id, content: JSON.stringify({ error: detail }) }); }
          }
          if (!activation?.ready) throw new Error('No ready context selection after three recorded comparison attempts.');
          const answer = await invoke([{ role: 'system', content: `${answerPrompt}\n${knowledgePrompt}` }, { role: 'user', content: specimen.goal },
            { role: 'user', content: JSON.stringify(knowledgeForModel({ knowledge: { activation } })) }]);
          if (answer.status !== 'complete') throw new Error(answer.error ?? answer.status); output = answer.text.trim();
        } catch (failure) { probeError = failure instanceof Error ? failure.message : String(failure); }
        const probe = { ...specimen, output, error: probeError, pass: !probeError && output === specimen.expected, calls: attempts.size - before,
          elapsedMs: performance.now() - probeStarted, coverage: offer.candidates.coverage };
        probes.push(probe); console.log(JSON.stringify({ records: count, enabled, ...probe }));
      }
      const page = await persistence.knowledge('browse', 0, 100);
      trace.push({ kind: 'current-knowledge-page', page, sourceUnchanged: true });
    } catch (failure) { error = persistenceDetail(failure, failure instanceof Error ? failure.message : String(failure)); }
    finally { await work.close(); await tools.close(); await models.close(); await persistence.close(); }
    const calls = [...attempts.values()], result = { records: count, enabled, review, reviewCalls, sourceUnchanged, beforeGraph, afterGraph, probes, error, elapsedMs: performance.now() - started,
      calls: calls.length, usage: calls.map(attempt => attempt.usage), pass: !error && probes.length === 3 && probes.every(probe => (probe as { pass: boolean }).pass) };
    results.push(result); await writeFile(join(directory, 'trace.json'), JSON.stringify(trace, null, 2));
    await writeFile(join(root, 'results.json'), JSON.stringify({ build: __ADA_BUILD__, context, results }, null, 2)); console.log(JSON.stringify(result));
  }
  console.log(JSON.stringify({ directory: root }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
