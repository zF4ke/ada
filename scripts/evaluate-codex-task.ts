import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { codexChoice, codexChoices, codexEffortsFor } from '../packages/protocol/src/models.ts';
import fileFixture from '../resources/prompts/tests/task-file-fixture.md';
import toolkitFixture from '../resources/prompts/tests/task-toolkit-fixture.md';
import delegatedToolkitFixture from '../resources/prompts/tests/task-delegated-toolkit-fixture.md';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to run one isolated task through Codex subscription access.'); return; }
  const modelIndex = process.argv.indexOf('--model');
  const model = modelIndex < 0 ? codexChoice.id : process.argv[modelIndex + 1];
  if (!model || !codexChoices.some(choice => choice.id === model)) throw new Error('Choose an available codex/ model identifier.');
  const effortIndex = process.argv.indexOf('--effort');
  const requestedEffort = effortIndex < 0 ? undefined : process.argv[effortIndex + 1];
  const effort = codexEffortsFor(model).find(value => value === requestedEffort);
  if (effortIndex >= 0 && !effort) throw new Error('Choose a reasoning effort supported by the selected model.');
  const delegated = process.argv.includes('--delegated-toolkit');
  const toolkit = delegated || process.argv.includes('--toolkit');
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex task '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', ...(effort ? { effort } : {}) }], embedding: null });
  const models = new ModelService(persistence, directory), work = new WorkCoordinator(persistence, models, new LocalTools(directory));
  const began = performance.now();
  const taskId = randomUUID(), report: Record<string, unknown> = { directory, taskId, model, effort, at: new Date().toISOString() };
  try {
    await models.initialize(); await work.initialize();
    work.on('fault', error => { report.fault = String(error); });
    await work.command({ commandId: randomUUID(), taskId, kind: 'start', model,
      goal: delegated ? delegatedToolkitFixture : toolkit ? toolkitFixture : fileFixture });
    const deadline = Date.now() + (toolkit ? 600_000 : 180_000);
    while (true) {
      const task = await persistence.work('task', taskId);
      if (task?.status === 'completed') { report.task = task; break; }
      if (Date.now() > deadline || task?.status === 'failed') throw new Error(`Task did not complete: ${task?.status}. ${task?.waitReason ?? ''}`);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (toolkit) {
      const application = await persistence.toolkit('state', 'fixture-reading-list');
      report.application = application;
      const operations = await persistence.work('attempts', taskId);
      if (!report.application || !operations.some(operation => operation.adapter === 'toolkit_state' && operation.outcome === 'succeeded') || operations.filter(operation => operation.adapter === 'toolkit_action' && operation.outcome === 'succeeded').length < 2) throw new Error('The task did not use and verify its registered application.');
      const books: unknown = application?.state && typeof application.state === 'object' ? Reflect.get(application.state, 'books') : undefined;
      if (!Array.isArray(books) || books.length !== 1 || books[0]?.title !== 'Synthetic Book' || books[0]?.page !== 37) throw new Error('The application did not retain exactly the requested book and page.');
      if (delegated) {
        const children = await persistence.work('children', taskId);
        report.children = children;
        const release = application && await persistence.toolkit('release', application.releaseId);
        if (!release || !children.some(child => child.id === release.taskId && child.status === 'completed')) throw new Error('The capability was not supplied by a completed direct child.');
        const childOperations = await persistence.work('attempts', release.taskId);
        report.childOperations = childOperations;
        if (!childOperations.some(operation => operation.adapter === 'register_toolkit' && operation.outcome === 'succeeded') || childOperations.some(operation => operation.adapter === 'toolkit_action')) throw new Error('The child did not isolate construction from the parent application actions.');
        if (!operations.some(operation => operation.adapter === 'delegate_task' && operation.outcome === 'succeeded')) throw new Error('The parent did not retain a successful delegation receipt.');
      }
    } else {
      report.content = await readFile(join(directory, 'workspaces', taskId, 'marker.txt'), 'utf8');
      if (report.content !== 'ADA_TASK_29') throw new Error('Saved content did not match.');
    }
    report.pass = true;
  } catch (error) { report.pass = false; report.error = error instanceof Error ? error.message : String(error); process.exitCode = 1; }
  finally {
    await work.close(); await models.close();
    report.durationMs = Math.round(performance.now() - began);
    report.operations = await persistence.work('attempts', taskId);
    report.costs = await persistence.costs(new Date(Date.now() - 60 * 60_000).toISOString());
    await persistence.close();
    await mkdir('tmp/evaluations', { recursive: true });
    const path = resolve('tmp/evaluations', `codex-task-${taskId}.json`);
    await writeFile(path, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ pass: report.pass, error: report.error, durationMs: report.durationMs, path }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
