import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { ModelService } from '../apps/server/src/models/service.ts';
import { validateLocalConfiguration } from '../apps/server/src/models/local.ts';
import { localChoice } from '../packages/protocol/src/models.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

const argument = (name: string, fallback: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
async function main() {
  const local = validateLocalConfiguration({ baseUrl: argument('url', 'http://127.0.0.1:1234/v1'), model: argument('model', ''),
    contextLength: Number(argument('context', '8192')), maxOutputTokens: Number(argument('output', '2048')), images: false });
  const directory = await mkdtemp(join(tmpdir(), 'Ada local qualification ')); const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const models = new ModelService(persistence, directory); await models.initialize(false);
  await models.configure({ version: 1, selected: localChoice.id, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }], embedding: null, local });
  const requests: { id: string; bytes: number; tools: number }[] = [], modelAttempts = new Map<string, ModelAttempt>();
  const measuredModels = { invoke: async (raw: unknown, signal?: AbortSignal) => {
    const input = raw as { id: string; tools?: unknown[] }; requests.push({ id: input.id, bytes: Buffer.byteLength(JSON.stringify(raw)), tools: input.tools?.length ?? 0 });
    if (requests.length > 6) throw new Error('Qualification stopped after six model calls.'); return models.invoke(raw, signal);
  }, attempt: (id: string) => models.attempt(id), cancel: (id: string) => models.cancel(id), contextWindow: (id: string) => models.contextWindow(id), state: () => models.state() };
  models.on('attempt', (attempt: ModelAttempt) => modelAttempts.set(attempt.id, attempt));
  const work = new WorkCoordinator(persistence, measuredModels, new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe'))), 1);
  const faults: string[] = []; work.on('fault', error => faults.push(String(error))); await work.initialize();
  const taskId = randomUUID(), nonce = randomUUID(), workspace = join(directory, 'workspaces', taskId); await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, 'input.txt'), nonce);
  const started = Date.now(), reportPath = argument('report', 'artifacts/local-task-qualification.json');
  let task, passed = false;
  try {
    await work.command({ kind: 'start', commandId: randomUUID(), taskId, model: localChoice.id,
      goal: 'Read input.txt in your task workspace. Write its exact contents to output.txt. Verify output.txt by reading it, then finish_task with the checked file and the observed operation IDs. This is a disposable qualification task. Use only read_file, write_file and finish_task. Do not use shell, browser, network, self-change, skills or other files.' });
    while (Date.now() - started < 180000 && requests.length <= 6) {
      task = await persistence.work('task', taskId);
      if (task && ['completed', 'failed', 'waiting', 'stopped'].includes(task.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    passed = task?.status === 'completed' && await readFile(join(workspace, 'output.txt'), 'utf8').catch(() => '') === nonce;
  } finally {
    if (task && !['completed', 'failed', 'stopped'].includes(task.status)) await work.command({ kind: 'stop', taskId, commandId: randomUUID(), revision: task.revision });
    await work.close(); await models.close();
    const attempts = await persistence.work('attempts', taskId);
    const report = { observedAt: new Date().toISOString(), local, directory, taskId, elapsedMs: Date.now() - started, passed, task, requests, faults,
      modelAttempts: [...modelAttempts.values()].map(attempt => ({ id: attempt.id, status: attempt.status, startedAt: attempt.startedAt, endedAt: attempt.endedAt, usage: attempt.usage, error: attempt.error, failure: attempt.failure, tools: attempt.tools?.map(tool => tool.name) })),
      operations: attempts.map(attempt => ({ adapter: attempt.adapter, outcome: attempt.outcome, operationId: attempt.operationId })) };
    await mkdir(dirname(reportPath), { recursive: true }); await writeFile(reportPath, JSON.stringify(report, null, 2)); await persistence.close();
    console.log(JSON.stringify({ passed, elapsedMs: report.elapsedMs, calls: requests.length, taskStatus: task?.status, report: reportPath, retainedData: directory }));
    if (!passed) process.exitCode = 1;
  }
}
void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
