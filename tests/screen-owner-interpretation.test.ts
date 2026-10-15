import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';

class RefusingDesktop extends WindowsProcess {
  captures = 0;
  async run(request: ProcessRequest): Promise<ProcessOutcome> {
    const input = JSON.parse(request.input!.toString());
    if (input.action === 'observe') this.captures++;
    const stdout = JSON.stringify(input.action === 'state' ? { stateToken: 'same-held-input' } : {
      stateToken: 'same-held-input', error: 'An input button or modifier is held. Wait for the owner.', effectMayHaveOccurred: false,
    });
    return { outcome: 'exited', started: true, released: true, exitCode: input.action === 'state' ? 0 : 1, stdout, stderr: '', outputBytes: stdout.length, truncated: false };
  }
}

for (const kind of ['steer', 'resume'] as const) test(`a committed natural owner ${kind} permits one retry only for its target`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen owner response ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const desktop = new RefusingDesktop(), screen = new ScreenTools('fixture.exe', desktop), tools = new LocalTools(directory, undefined, undefined, screen);
  const targetId = randomUUID(), unrelatedId = randomUUID(), content = kind === 'steer' ? 'Try the chosen screen task again.' : 'Resume the chosen screen task.';
  const models = {
    cancel() {},
    state: () => ({ configuration: defaultConfiguration(), catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw), task = (await persistence.work('task', targetId))!;
      const consequence = { kind, taskId: targetId, revision: task.revision, ...(kind === 'steer' ? { goal: 'Try the chosen screen task again.' } : {}), span: { start: 0, end: content.length, quote: content } };
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [consequence] } };
      return { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '', tools: [tool], usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' },
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const work = new WorkCoordinator(persistence, models, tools), interpreter = new ConversationInterpreter(persistence, models, work);
  await work.suspend();
  try {
    for (const taskId of [targetId, unrelatedId]) await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Screen fixture.', model: 'fixture' });
    if (kind === 'resume') await persistence.work('apply', { kind: 'pause', commandId: randomUUID(), taskId: targetId, revision: (await persistence.work('task', targetId))!.revision });
    const observe = (taskId: string) => screen.execute(persistence, directory, taskId, randomUUID(), 'screen_observe', {}, new AbortController().signal, async () => true);
    for (const taskId of [targetId, unrelatedId]) { await observe(taskId); await observe(taskId); }
    assert.equal(desktop.captures, 2);
    const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content };
    await persistence.accept(source); interpreter.kick();
    const deadline = Date.now() + 5000;
    while ((await persistence.interpretation('get', source.commandId))?.status !== 'handled') {
      assert.ok(Date.now() < deadline, 'Interpretation must commit.'); await new Promise(resolve => setTimeout(resolve, 10));
    }
    await interpreter.close();
    await observe(targetId); assert.equal(desktop.captures, 3, 'Only the committed owner target gets a fresh attempt.');
    await observe(unrelatedId); assert.equal(desktop.captures, 3, 'Unrelated refusal remains deferred.');
    await observe(targetId); assert.equal(desktop.captures, 3, 'A new refusal remains bounded after the one authorized attempt.');
  } finally { await interpreter.close(); await work.close(); await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
