import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { estimatedTaskInputTokens } from '../apps/server/src/work/context-calibration.ts';
import { taskToolGroups } from '../apps/server/src/work/tool-result-context.ts';
import { taskKnowledgePolicy } from '../apps/server/src/work/knowledge-preview.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';

type Request = { id: string; model: string; messages: ChatMessage[]; tools: ToolSchema[] };
const propose = (name: string, args: Record<string, unknown>) => ({ id: randomUUID(), name, arguments: args });
function respond(request: Request, tool: NonNullable<ModelAttempt['tools']>[number]): ModelAttempt {
  return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
    usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown', billing: 'subscription' }, tools: [tool],
    continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
}

test('native Codex completes past the total preview target without a forced handoff after selected instructions and a source contract', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native compaction ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')));
  const attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  const skillId = 'a'.repeat(64), instructions = 'Keep observed instructions and verify each result.\n'.repeat(480);
  let stage = 0, progress = 0, evidence = '', crossedPreviewTarget = false, forcedHandoff = false;
  const models = {
    async invoke(raw: unknown) {
      const request = raw as Request, names = request.tools.map(tool => tool.function.name), groups = taskToolGroups(request.messages).count;
      forcedHandoff ||= names.length === 1 && names[0] === 'compact_task_context';
      assert.notDeepEqual(names, ['compact_task_context'], 'Native provider continuity must not become a separate Ada handoff at the total preview target.');
      if (groups > 8 && estimatedTaskInputTokens(request) > taskKnowledgePolicy.preferredInputTokens) crossedPreviewTarget = true;
      let proposal;
      if (stage++ === 0) proposal = propose('read_skill', { id: skillId, project: null, path: 'SKILL.md', offset: 0, length: 32768 });
      else if (stage === 2) {
        evidence = JSON.parse(String(request.messages.filter(message => message.role === 'tool').at(-1)!.content)).operationId;
        proposal = propose('discover_tools', { names: ['self_change_contract'] });
      } else if (stage === 3) proposal = propose('self_change_contract', {});
      else if (progress++ < 11) proposal = propose('report_task_progress', { text: `Verified synthetic step ${progress}.` });
      else proposal = propose('finish_task', { outcome: 'completed', summary: 'Finished with the selected instructions and original contract.', files: [], evidence: [evidence] });
      const result = respond(request, proposal); attempts.set(request.id, result); return result;
    },
    async attempt(id: string) { return attempts.get(id); }, cancel() {},
    async contextWindow() { return 393216; }, async contextLimits() { return { contextLength: 393216 }; },
  };
  const execute = tools.execute.bind(tools);
  tools.execute = async (...args) => args[2] === 'read_skill' ? { outcome: 'succeeded', released: true, value: {
    id: skillId, name: 'native-fixture', path: 'SKILL.md', text: instructions, hash: createHash('sha256').update(instructions).digest('hex'),
    fileVersion: 'b'.repeat(64), bytes: Buffer.byteLength(instructions), offset: 0, nextOffset: Buffer.byteLength(instructions), complete: true,
  } } : args[2] === 'self_change_contract' ? { outcome: 'succeeded', released: true, value: {
    instructions: 'Retain exact source evidence and validate runtime adoption.\n'.repeat(720), sourceCheckout: join(directory, 'synthetic-checkout'),
  } } : execute(...args);
  const work = new WorkCoordinator(persistence, models, tools, 1, () => 5);
  work.on('fault', error => faults.push(error));
  try {
    await work.initialize();
    const command = { commandId: randomUUID(), kind: 'start' as const, taskId: randomUUID(), goal: 'Read the selected instructions and change contract. Verify the synthetic steps and finish.', model: 'codex/gpt-6.1-sol' };
    await work.command(command);
    const deadline = Date.now() + 10000;
    while ((await persistence.work('task', command.taskId))?.status !== 'completed') {
      if (faults.length) throw faults[0];
      if (forcedHandoff) throw new Error('The coordinator forced a compact-only handoff below native provider capacity.');
      if (Date.now() > deadline) throw new Error('The native fixture did not complete.');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(crossedPreviewTarget, true, 'The fixture must exercise aged working history past the total preview target.');
    const observed = await persistence.work('attempts', command.taskId);
    assert.equal(observed.filter(attempt => attempt.adapter === 'read_skill').length, 1);
    assert.equal(observed.filter(attempt => attempt.adapter === 'self_change_contract').length, 1);
    assert.equal(observed.filter(attempt => attempt.adapter === 'report_task_progress').length, 11);
    assert.equal(observed.filter(attempt => attempt.adapter === 'compact_task_context').length, 0);
    assert.deepEqual(faults, []);
  } finally {
    await work.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada native compaction '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
