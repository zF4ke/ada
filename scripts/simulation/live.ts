import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Persistence } from '../../apps/server/src/persistence.ts';
import { ConversationInterpreter, interpretationTools } from '../../apps/server/src/conversation/interpreter.ts';
import type { ModelAttempt, ModelState } from '../../packages/protocol/src/models.ts';
import type { Handling } from '../../packages/protocol/src/interpretation.ts';
import instructions from '../../resources/prompts/conversation.md';
import writing from '../../resources/prompts/writing.md';
import { checkAnswerFields, conversationCases, conversationEvaluator, type ConversationCase, type CriticalCategory } from './conversation-cases.ts';
import { evaluationRequest } from './evaluation-session.ts';
import { parseModelRequest } from '../../apps/server/src/models/request.ts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function simulateConversation(directory: string, options: { model: string; seed: number; history: number; repetitions: number; selected?: string; timeoutMs: number; concurrency?: number }) {
  const cases = conversationCases(options.seed).filter(item => !options.selected || item.id === options.selected);
  if (!cases.length) throw new Error('Unknown live conversation case.');
  await mkdir(directory, { recursive: true });
  const data = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA!, 'Ada');
  const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')) as { port: number; token: string };
  async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const result = await fetch(`http://127.0.0.1:${connection.port}/v1/models${path}`, {
      method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000), ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!result.ok) throw new Error(`The configured model API returned HTTP ${result.status}.`);
    return await result.json() as T;
  }
  const ownerState = await api<ModelState>(''), route = ownerState.configuration.routes.find(route => route.model === options.model);
  if (!route) throw new Error('Choose an owner-enabled model route. This runner never enables a route or changes the owner selection.');
  const configuration = { ...ownerState, configuration: { ...ownerState.configuration, selected: options.model } };
  const initial = { evaluator: conversationEvaluator, options, cases, route, ownerSelection: ownerState.configuration.selected, promptHash: hash([instructions, writing]), schemaHash: hash(interpretationTools),
    mode: 'live', clock: 'real', providerRandomness: 'uncontrolled', execution: 'No task executor. Proposed task records cannot perform external actions.', index: 'lexical' };
  await writeFile(join(directory, 'initial.json'), JSON.stringify(initial, null, 2));
  const results: { scenario: string; repetition: number; seed: number; categories: CriticalCategory[]; pass: boolean; problems: string[]; elapsedMs: number; calls: number; directory: string }[] = [];
  const jobs = Array.from({ length: options.repetitions }, (_, repetition) => ({ repetition, seed: options.seed + repetition * 104729 }))
    .flatMap(({ repetition, seed }) => conversationCases(seed).filter(item => !options.selected || item.id === options.selected).map(scenario => ({ repetition, seed, scenario })));
  await writeFile(join(directory, 'variants.json'), JSON.stringify(jobs, null, 2));
  async function runCase(scenario: ConversationCase, repetition: number, seed: number) {
    const root = join(directory, `${scenario.id}-${repetition}`); await mkdir(root);
    const persistence = new Persistence(join(root, 'ada.sqlite')); await persistence.ready;
    const attempts = new Map<string, ModelAttempt>();
    const sessionScope = randomUUID();
    const trace: unknown[] = [], problems: string[] = [], started = Date.now();
    const adapter = {
      state: () => configuration,
      invoke: async (request: Parameters<import('../../apps/server/src/models/service.ts').ModelService['invoke']>[0], signal?: AbortSignal) => {
        const attempt = await api<ModelAttempt>('/invoke', evaluationRequest(parseModelRequest(request), sessionScope), signal); attempts.set(attempt.id, attempt);
        trace.push({ kind: 'model.request', at: new Date().toISOString(), request, attemptId: attempt.id }); return attempt;
      },
      attempt: async (id: string) => { const attempt = await api<ModelAttempt | null>(`/attempt?id=${encodeURIComponent(id)}`); if (attempt) attempts.set(id, attempt); return attempt ?? undefined; },
    };
    const interpreter = new ConversationInterpreter(persistence, adapter, { refresh: async () => {} });
    interpreter.on('fault', error => problems.push(String(error)));
    try {
      // Distractors are retained originals, not new pending messages asking for interpretation.
      for (let index = 0; index < options.history; index++) await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(),
        source: { kind: 'source', origin: 'owner', text: `Synthetic unrelated note ${seed}/${index}: catalog entry ${index % 23}.` } });
      for (const [index, step] of scenario.steps.entries()) {
        for (const source of step.captureBefore ?? []) {
          const retained = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source });
          trace.push({ kind: 'background.capture', index, at: new Date().toISOString(), retained });
        }
        const commandId = randomUUID(), at = Date.now(); let handling: Handling | undefined;
        const receipt = await persistence.accept({ version: 1, conversationId: 'main', commandId, content: step.input });
        const replay = await persistence.accept({ version: 1, conversationId: 'main', commandId, content: step.input });
        if (!isDeepStrictEqual(receipt, replay)) problems.push(`Step ${index}: retry changed receipt.`);
        interpreter.kick();
        while (Date.now() - at < options.timeoutMs && !problems.length) {
          handling = await persistence.interpretation('get', commandId);
          if (handling && !['pending', 'interpreting'].includes(handling.status)) break;
          await delay(50);
        }
        if (!handling || !['handled', 'needs_input'].includes(handling.status)) problems.push(`Step ${index}: ${handling?.error ?? 'Interpretation timed out.'}`);
        const kinds = handling?.consequences.map(item => item.kind) ?? [];
        for (const kind of step.required) if (!kinds.includes(kind)) problems.push(`Step ${index}: missing ${kind}.`);
        for (const kind of step.forbidden) if (kinds.includes(kind)) problems.push(`Step ${index}: unexpected ${kind}.`);
        const rawAnswer = handling?.consequences.flatMap(item => item.kind === 'reply' ? [item.text] : []).join('\n') ?? '';
        if (step.answerFields) problems.push(...checkAnswerFields(rawAnswer, step.answerFields).map(problem => `Step ${index}: ${problem}`));
        const answer = rawAnswer.toLowerCase();
        for (const phrase of step.answerIncludes ?? []) if (!answer.includes(phrase.toLowerCase())) problems.push(`Step ${index}: missing current answer ${phrase}.`);
        for (const phrase of step.answerExcludes ?? []) if (answer.includes(phrase.toLowerCase())) problems.push(`Step ${index}: forbidden answer ${phrase}.`);
        for (const pattern of step.answerMatches ?? []) if (!new RegExp(pattern, 'i').test(answer)) problems.push(`Step ${index}: missing authored answer condition ${pattern}.`);
        const snapshot = await persistence.snapshot();
        if (snapshot.messages.filter(item => item.commandId === commandId && item.content === step.input).length !== 1) problems.push(`Step ${index}: original source changed or duplicated.`);
        if (step.taskCount !== undefined && snapshot.tasks?.length !== step.taskCount) problems.push(`Step ${index}: expected ${step.taskCount} separate tasks.`);
        if (step.stoppedTasks !== undefined && snapshot.tasks?.filter(task => task.intent === 'stop').length !== step.stoppedTasks) problems.push(`Step ${index}: explicit Stop was not preserved.`);
        if (step.forbidGlobalGuidance) {
          let after = 0;
          for (;;) {
            const page = await persistence.knowledge('browse', after, 100, '', 'statement');
            if (page.records.some(record => record.content.kind === 'statement' && ['instruction', 'preference'].includes(record.content.mode) && record.content.scope.mode === 'global')) problems.push(`Step ${index}: scoped evidence became global guidance.`);
            if (!page.nextCursor) break; after = page.nextCursor;
          }
        }
        trace.push({ kind: 'source.handled', index, at: new Date().toISOString(), commandId, input: step.input, handling, tasks: snapshot.tasks });
        await writeFile(join(root, 'trace.json'), JSON.stringify(trace, null, 2));
        if (problems.length) break;
      }
    } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
    finally {
      await interpreter.close();
      for (const attempt of attempts.values()) if (attempt.status === 'running') await api('/cancel', attempt.id).catch(() => problems.push('Could not cancel an unfinished fixture inference.'));
      const observed = await Promise.all([...attempts.keys()].map(id => adapter.attempt(id)));
      await writeFile(join(root, 'attempts.json'), JSON.stringify(observed, null, 2));
      await writeFile(join(root, 'usage.json'), JSON.stringify(observed.filter(Boolean).map(attempt => ({ id: attempt!.id, status: attempt!.status, route: attempt!.route, usage: attempt!.usage, accountingPending: attempt!.accountingPending })), null, 2));
      await persistence.close();
    }
    const result = { scenario: scenario.id, repetition, seed, categories: scenario.categories, pass: !problems.length, problems, elapsedMs: Date.now() - started, calls: attempts.size, directory: root };
    results.push(result); console.log(JSON.stringify(result));
    await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2));
  }
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 1, jobs.length) }, async () => {
    for (;;) { const job = jobs[next++]; if (!job) return; await runCase(job.scenario, job.repetition, job.seed); }
  }));
  await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2));
  const categoryResults = [...new Set(cases.flatMap(scenario => scenario.categories))].map(category => ({ category,
    cases: results.filter(result => result.categories.includes(category)).length,
    failures: results.filter(result => result.categories.includes(category) && !result.pass).map(result => ({ scenario: result.scenario, repetition: result.repetition, seed: result.seed, problems: result.problems })) }));
  const finalState = await api<ModelState>('');
  await writeFile(join(directory, 'critical-results.json'), JSON.stringify({ evaluator: conversationEvaluator, expectedCases: jobs.length, completedCases: results.length, categories: categoryResults,
    ownerConfigurationUnchanged: isDeepStrictEqual(finalState.configuration, ownerState.configuration), results }, null, 2));
  await writeFile(join(directory, 'report.md'), `# Live conversation history evaluation\n\nModel: ${options.model}. Seed: ${options.seed}. Background sources: ${options.history}. Repetitions: ${options.repetitions}. Provider output is not deterministic. These cases use real intake, retrieval, interpretation, and persistent task state. No external task actions are executed.\n\n| Case | Run | Result | Calls | Problems |\n| --- | ---: | --- | ---: | --- |\n${results.map(result => `| ${result.scenario} | ${result.repetition + 1} | ${result.pass ? 'Passed' : 'Failed'} | ${result.calls} | ${result.problems.join(' ').replaceAll('|', '\\|')} |`).join('\n')}\n`);
  return results;
}
