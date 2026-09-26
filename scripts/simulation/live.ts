import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Persistence } from '../../apps/server/src/persistence.ts';
import { ModelService } from '../../apps/server/src/models/service.ts';
import { ConversationInterpreter, interpretationTools } from '../../apps/server/src/conversation/interpreter.ts';
import { codexChoice, type ModelAttempt } from '../../packages/protocol/src/models.ts';
import type { Handling } from '../../packages/protocol/src/interpretation.ts';
import instructions from '../../resources/prompts/conversation.md';
import writing from '../../resources/prompts/writing.md';
import { conversationCases, conversationEvaluator } from './conversation-cases.ts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function simulateConversation(directory: string, options: { model: string; seed: number; history: number; repetitions: number; selected?: string; timeoutMs: number }) {
  if (options.model !== codexChoice.id) throw new Error('This isolated live runner currently supports the configured Codex subscription route. No API or paid fallback is selected.');
  const cases = conversationCases(options.seed).filter(item => !options.selected || item.id === options.selected);
  if (!cases.length) throw new Error('Unknown live conversation case.');
  await mkdir(directory, { recursive: true });
  const initial = { evaluator: conversationEvaluator, options, cases, promptHash: hash([instructions, writing]), schemaHash: hash(interpretationTools),
    mode: 'live', clock: 'real', providerRandomness: 'uncontrolled', execution: 'No task executor. Proposed task records cannot perform external actions.', index: 'lexical' };
  await writeFile(join(directory, 'initial.json'), JSON.stringify(initial, null, 2));
  const results: { scenario: string; repetition: number; pass: boolean; problems: string[]; elapsedMs: number; calls: number; directory: string }[] = [];
  for (let repetition = 0; repetition < options.repetitions; repetition++) for (const scenario of cases) {
    const root = join(directory, `${scenario.id}-${repetition}`); await mkdir(root);
    const persistence = new Persistence(join(root, 'ada.sqlite')); await persistence.ready;
    await persistence.saveModelConfiguration({ version: 1, selected: options.model, routes: [{ model: options.model, providers: ['codex'], charging: 'subscription' }], embedding: null });
    const models = new ModelService(persistence, root), attempts = new Map<string, ModelAttempt>();
    const trace: unknown[] = [], problems: string[] = [], started = Date.now();
    const adapter = {
      state: () => models.state(),
      invoke: async (...args: Parameters<ModelService['invoke']>) => {
        const attempt = await models.invoke(...args); attempts.set(attempt.id, attempt);
        trace.push({ kind: 'model.request', at: new Date().toISOString(), request: args[0], attemptId: attempt.id }); return attempt;
      },
      attempt: async (id: string) => { const attempt = await models.attempt(id); if (attempt) attempts.set(id, attempt); return attempt; },
    };
    const interpreter = new ConversationInterpreter(persistence, adapter, { refresh: async () => {} });
    interpreter.on('fault', error => problems.push(String(error)));
    try {
      await models.initialize();
      if (!models.state().configured) throw new Error('The requested subscription route is unavailable. No fallback was attempted.');
      // Distractors are retained originals, not new pending messages asking for interpretation.
      for (let index = 0; index < options.history; index++) await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(),
        source: { kind: 'source', origin: 'owner', text: `Synthetic unrelated note ${options.seed}/${index}: catalog entry ${index % 23}.` } });
      for (const [index, step] of scenario.steps.entries()) {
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
        const answer = handling?.consequences.flatMap(item => item.kind === 'reply' ? [item.text] : []).join('\n').toLowerCase() ?? '';
        for (const phrase of step.answerIncludes ?? []) if (!answer.includes(phrase.toLowerCase())) problems.push(`Step ${index}: missing current answer ${phrase}.`);
        for (const phrase of step.answerExcludes ?? []) if (answer.includes(phrase.toLowerCase())) problems.push(`Step ${index}: forbidden answer ${phrase}.`);
        for (const pattern of step.answerMatches ?? []) if (!new RegExp(pattern, 'i').test(answer)) problems.push(`Step ${index}: missing authored answer condition ${pattern}.`);
        const snapshot = await persistence.snapshot();
        if (snapshot.messages.filter(item => item.commandId === commandId && item.content === step.input).length !== 1) problems.push(`Step ${index}: original source changed or duplicated.`);
        if (step.taskCount !== undefined && snapshot.tasks?.length !== step.taskCount) problems.push(`Step ${index}: expected ${step.taskCount} separate tasks.`);
        if (step.stoppedTasks !== undefined && snapshot.tasks?.filter(task => task.intent === 'stop').length !== step.stoppedTasks) problems.push(`Step ${index}: explicit Stop was not preserved.`);
        trace.push({ kind: 'source.handled', index, at: new Date().toISOString(), commandId, input: step.input, handling, tasks: snapshot.tasks });
        await writeFile(join(root, 'trace.json'), JSON.stringify(trace, null, 2));
        if (problems.length) break;
      }
    } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
    finally {
      await interpreter.close(); await models.close();
      const observed = await Promise.all([...attempts.keys()].map(id => persistence.modelAttempt(id)));
      await writeFile(join(root, 'attempts.json'), JSON.stringify(observed, null, 2));
      await writeFile(join(root, 'costs.json'), JSON.stringify(await persistence.costs(new Date(started).toISOString()), null, 2));
      await persistence.close();
    }
    const result = { scenario: scenario.id, repetition, pass: !problems.length, problems, elapsedMs: Date.now() - started, calls: attempts.size, directory: root };
    results.push(result); console.log(JSON.stringify(result));
    await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2));
  }
  await writeFile(join(directory, 'report.md'), `# Live conversation history evaluation\n\nModel: ${options.model}. Seed: ${options.seed}. Background sources: ${options.history}. Repetitions: ${options.repetitions}. Provider output is not deterministic. These cases use real intake, retrieval, interpretation, and persistent task state. No external task actions are executed.\n\n| Case | Run | Result | Calls | Problems |\n| --- | ---: | --- | ---: | --- |\n${results.map(result => `| ${result.scenario} | ${result.repetition + 1} | ${result.pass ? 'Passed' : 'Failed'} | ${result.calls} | ${result.problems.join(' ').replaceAll('|', '\\|')} |`).join('\n')}\n`);
  return results;
}
