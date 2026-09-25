import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { codexChoice } from '../packages/protocol/src/models.ts';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to run one isolated task through Codex subscription access.'); return; }
  const toolkit = process.argv.includes('--toolkit');
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex task '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: codexChoice.id, routes: [{ model: codexChoice.id, providers: ['codex'], charging: 'subscription' }], embedding: null });
  const models = new ModelService(persistence, directory), work = new WorkCoordinator(persistence, models, new LocalTools(directory));
  const taskId = randomUUID(), report: Record<string, unknown> = { directory, taskId, at: new Date().toISOString() };
  try {
    await models.initialize(); await work.initialize();
    work.on('fault', error => { report.fault = String(error); });
    await work.command({ commandId: randomUUID(), taskId, kind: 'start', model: codexChoice.id,
      goal: toolkit
        ? 'This is an isolated development fixture. Build and register a reusable toolkit application with id fixture-reading-list. It stores books with a title and current page. Support adding a book and updating its page. Verify both actions and meaningful boundary cases with disposable manifest checks. Then use the registered toolkit actions to add a book titled Synthetic Book and set its page to 37. Read the authoritative application state to verify the result before finishing. Keep this small and self-contained. Do not use the network or access directories outside this task workspace. Do not create a UI for this fixture.'
        : 'Create marker.txt in your task workspace containing exactly ADA_TASK_29, verify the saved content, and finish with the file and the observed verification evidence. This is an isolated development fixture. Do not use the network or access any other directories.' });
    const deadline = Date.now() + (toolkit ? 600_000 : 180_000);
    while (true) {
      const task = await persistence.work('task', taskId);
      if (task?.status === 'completed') { report.task = task; break; }
      if (Date.now() > deadline || task?.status === 'failed' || task?.status === 'waiting' && task.needsAttention) throw new Error(`Task did not complete: ${task?.status}.`);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (toolkit) {
      const application = await persistence.toolkit('state', 'fixture-reading-list');
      report.application = application;
      const operations = await persistence.work('attempts', taskId);
      if (!report.application || !operations.some(operation => operation.adapter === 'toolkit_state' && operation.outcome === 'succeeded') || operations.filter(operation => operation.adapter === 'toolkit_action' && operation.outcome === 'succeeded').length < 2) throw new Error('The task did not use and verify its registered application.');
      const containsBook = (value: unknown): boolean => Boolean(value && typeof value === 'object' && (
        !Array.isArray(value) && Reflect.get(value, 'title') === 'Synthetic Book' && Reflect.get(value, 'page') === 37 || Object.values(value).some(containsBook)));
      if (!containsBook(application?.state)) throw new Error('The application did not retain the requested book and page.');
    } else {
      report.content = await readFile(join(directory, 'workspaces', taskId, 'marker.txt'), 'utf8');
      if (report.content !== 'ADA_TASK_29') throw new Error('Saved content did not match.');
    }
    report.pass = true;
  } catch (error) { report.pass = false; report.error = error instanceof Error ? error.message : String(error); process.exitCode = 1; }
  finally {
    await work.close(); await models.close();
    report.operations = await persistence.work('attempts', taskId);
    report.costs = await persistence.costs(new Date(Date.now() - 60 * 60_000).toISOString());
    await persistence.close();
    await mkdir('tmp/evaluations', { recursive: true });
    const path = resolve('tmp/evaluations', `codex-task-${taskId}.json`);
    await writeFile(path, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ pass: report.pass, error: report.error, path }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
