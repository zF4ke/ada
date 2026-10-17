import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationStore } from '../../apps/server/src/store.ts';
import { openDatabase } from '../../apps/server/src/security/database.ts';
import { Persistence } from '../../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../../apps/server/src/work/coordinator.ts';
import { ConversationFollowThrough } from '../../apps/server/src/conversation/follow-through.ts';
import { LocalTools } from '../../apps/server/src/work/tools.ts';
import type { ModelAttempt } from '../../packages/protocol/src/models.ts';
import type { parseModelRequest } from '../../apps/server/src/models/request.ts';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada work loop benchmark '));
  let persistence: Persistence | undefined, work: WorkCoordinator | undefined, replies: ConversationFollowThrough | undefined;
  try {
    const seed = new ConversationStore(join(directory, 'ada.sqlite'));
    const archived = randomUUID();
    seed.work.apply({ kind: 'start', commandId: randomUUID(), taskId: archived, model: 'fixture', goal: 'Synthetic archived history.' });
    seed.close();
    const db = openDatabase(join(directory, 'ada.sqlite'));
    try {
      db.prepare("UPDATE task SET intent='stop',status='stopped',continuation=? WHERE task_id=?")
        .run(JSON.stringify({ version: 1, stage: 'model', step: randomUUID(), messages: [{ role: 'assistant', content: 'Synthetic retained text. '.repeat(Math.ceil(96 * 1024 * 1024 / 25)) }] }), archived);
    } finally { db.close(); }
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const methods: Record<string, number> = {}, read = persistence.work.bind(persistence);
    persistence.work = (async (method: string, ...args: unknown[]) => { methods[method] = (methods[method] ?? 0) + 1; return Reflect.apply(read, persistence, [method, ...args]); }) as typeof persistence.work;
    let calls = 0;
    const attempts = new Map<string, ModelAttempt>(), faults: string[] = [];
    const models = {
      async invoke(raw: unknown) {
        const request = raw as ReturnType<typeof parseModelRequest>;
        const name = ++calls <= 8 ? 'read_file' : 'finish_task';
        const args = name === 'read_file' ? { path: 'fixture.txt' } : { outcome: 'completed', summary: 'Synthetic workflow complete.', files: [], evidence: [] };
        const id = randomUUID();
        const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), status: 'complete', text: '',
          usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [{ id, name, arguments: args }],
          continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
        attempts.set(request.id, result); return result;
      },
      async attempt(id: string) { return attempts.get(id); }, cancel() {},
    };
    work = new WorkCoordinator(persistence, models, new LocalTools(directory), 1);
    replies = new ConversationFollowThrough(persistence, models);
    work.on('fault', error => faults.push(String(error))); replies.on('fault', error => faults.push(String(error)));
    work.on('change', () => replies!.kick()); await work.initialize();
    const taskId = randomUUID(); await mkdir(join(directory, 'workspaces', taskId), { recursive: true });
    await writeFile(join(directory, 'workspaces', taskId, 'fixture.txt'), 'Disposable local fixture.');
    const started = performance.now();
    await work.command({ kind: 'start', commandId: randomUUID(), taskId, model: 'fixture', goal: 'Read fixture.txt eight times, then finish.' });
    while ((await persistence.work('task', taskId))?.status !== 'completed') {
      if (performance.now() - started > 90_000) throw new Error('Synthetic task exceeded its benchmark deadline.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const elapsedMs = Math.round(performance.now() - started);
    if (faults.length) throw new Error(faults.join('\n'));
    console.log(JSON.stringify({ elapsedMs, modelCalls: calls, historyMiB: 96, methods, fakeModels: true, screenActions: false }));
  } finally { await replies?.close(); await work?.close(); await persistence?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
