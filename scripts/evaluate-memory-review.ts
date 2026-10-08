import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModelService } from '../apps/server/src/models/service.ts';
import { LocalModels, validateLocalConfiguration } from '../apps/server/src/models/local.ts';
import { localChoice, type ModelAttempt } from '../packages/protocol/src/models.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

const argument = (name: string, fallback: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;

/** Exercises genuine review tools on disposable synthetic evidence without changing owner settings. */
async function main() {
  const local = validateLocalConfiguration({ baseUrl: argument('url', 'http://127.0.0.1:1234/v1'), model: argument('model', ''),
    contextLength: Number(argument('context', '32768')), maxOutputTokens: Number(argument('output', '2048')), images: false, generationProfile: argument('profile', 'qwen35') });
  const inventory = await new LocalModels().inspect(local.baseUrl);
  if (!inventory.models.includes(local.model)) throw new Error('The requested local model is not currently available.');
  const directory = await mkdtemp(join(tmpdir(), 'Ada memory qualification ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const models = new ModelService(persistence, directory); await models.initialize(false);
  await models.configure({ version: 1, selected: localChoice.id, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }], embedding: null, local });
  const modelAttempts = new Map<string, ModelAttempt>(), requests: { id: string; bytes: number; tools: number }[] = [];
  models.on('attempt', (attempt: ModelAttempt) => modelAttempts.set(attempt.id, attempt));
  const measured = { invoke: async (raw: unknown, signal?: AbortSignal) => {
    const request = raw as { id: string; tools?: unknown[] }; requests.push({ id: request.id, bytes: Buffer.byteLength(JSON.stringify(raw)), tools: request.tools?.length ?? 0 });
    return models.invoke(raw, signal);
  }, attempt: (id: string) => models.attempt(id), cancel: (id: string) => models.cancel(id), contextWindow: (id: string) => models.contextWindow(id), contextLimits: (id: string) => models.contextLimits(id), state: () => models.state() };
  const work = new WorkCoordinator(persistence, measured, new LocalTools(directory), 1), faults: string[] = [];
  work.on('fault', error => faults.push(String(error))); await work.initialize();
  const texts = [
    'For project Lantern, all backups must stay on this PC. Do not upload Lantern backups to any cloud provider. This restriction applies to the full project.',
    'For project Lantern, the current recovery plan stores all project backups in a cloud storage account. The plan claims this satisfies every backup requirement, but no exception to the local-only restriction was agreed.',
  ];
  const sources: { recordId: string; revisionId: string }[] = [];
  for (const text of texts) sources.push(await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } }));
  const review = (await persistence.reviews('poll', localChoice.id))!;
  if (!review) throw new Error('The disposable review was not scheduled.');
  const started = Date.now(), timeout = Number(argument('timeout', '600000')); let task;
  const reportPath = argument('report', 'artifacts/memory-review-qualification.json');
  try {
    await work.refresh();
    while (Date.now() - started < timeout) {
      task = await persistence.work('task', review.id);
      if (task && ['completed', 'failed', 'waiting', 'stopped'].includes(task.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  } finally {
    task = await persistence.work('task', review.id);
    const completed = task?.status === 'completed';
    if (task && !['completed', 'failed', 'stopped'].includes(task.status)) await work.command({ kind: 'stop', taskId: task.id, commandId: randomUUID(), revision: task.revision });
    await work.close(); await models.close();
    const operations = await persistence.work('attempts', review.id), insights = (await persistence.insights('page', randomUUID())).items;
    const citedBothSources = insights.some(insight => sources.every(source => insight.evidence.some(ref => ref.recordId === source.recordId && ref.revisionId === source.revisionId)));
    const report = { observedAt: new Date().toISOString(), local, directory, elapsedMs: Date.now() - started, completed, citedBothSources,
      taskStatus: task?.status, taskSummary: (task?.continuation as { result?: unknown } | null)?.result, waitReason: task?.waitReason, requests, faults, sources, insights,
      modelAttempts: [...modelAttempts.values()].map(attempt => ({ id: attempt.id, status: attempt.status, usage: attempt.usage, error: attempt.error, failure: attempt.failure, tools: attempt.tools?.map(tool => tool.name), text: attempt.text, finishReason: attempt.finishReason })),
      operations: operations.map(operation => ({ adapter: operation.adapter, outcome: operation.outcome, result: operation.result })) };
    await mkdir(dirname(reportPath), { recursive: true }); await writeFile(reportPath, JSON.stringify(report, null, 2)); await persistence.close();
    console.log(JSON.stringify({ completed, citedBothSources, elapsedMs: report.elapsedMs, calls: requests.length, taskStatus: task?.status, report: reportPath, retainedData: directory }));
    if (!completed || !citedBothSources) process.exitCode = 1;
  }
}
void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
