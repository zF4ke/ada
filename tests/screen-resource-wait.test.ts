import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { ScreenActivity } from '../apps/server/src/work/screen-feedback.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';

test('a brief resource wait preserves the latest observation for native validation without another model capture', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen resource wait ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let work: WorkCoordinator | undefined;
  try {
    const requests: string[] = [];
    class Desktop extends WindowsProcess {
      override async run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ProcessOutcome> {
        signal.throwIfAborted(); assert.equal(await authorize(), true);
        const input = JSON.parse(request.input!.toString()); requests.push(input.action);
        const result = input.action === 'observe' ? { observation: { window: 'fixture', focusedControl: 'control', pid: 3, processStartedAt: '2026-10-17T00:00:00Z',
          title: 'Fixture', observedAt: new Date().toISOString(), dpi: 96, bounds: { left: 0, top: 0, right: 400, bottom: 300 } },
          png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=', scope: 'foreground-window-screen-rectangle' } : { accepted: true, goalVerified: false };
        return { outcome: 'exited', started: true, released: true, exitCode: 0, stdout: JSON.stringify(result), stderr: '', truncated: false, outputBytes: 0 };
      }
    }
    const configuration: ModelState = { configuration: { version: 1, selected: 'fixture', routes: [{ model: 'fixture', charging: 'free', providers: ['fixture'] }], embedding: null },
      catalog: [{ id: 'fixture', name: 'Fixture', modalities: ['text'], endpoints: [], observedAt: new Date().toISOString(), intelligence: null }], configured: true, embeddingMetadata: null, liveVerified: [] };
    const taskId = randomUUID(), attempts = new Map<string, ModelAttempt>(), faults: unknown[] = []; let calls = 0, blocker: string | undefined;
    const models = { state: () => configuration, cancel() {}, async attempt(id: string) { return attempts.get(id); }, async invoke(raw: unknown): Promise<ModelAttempt> {
      const request = parseModelRequest(raw), step = calls++;
      const toolResult = [...request.messages].reverse().find(message => message.role === 'tool');
      const observed = toolResult ? JSON.parse(String(toolResult.content)).result : undefined;
      if (step === 2) {
        const id = randomUUID(); await persistence.work('apply', { kind: 'start', taskId: id, commandId: randomUUID(), goal: 'Hold disposable local resources.', model: 'fixture' });
        const claim = (await persistence.work('claim', [taskId]))!;
        blocker = (await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'fixture', request: {}, resources: [{ key: 'local', mode: 'write' }] }, randomUUID())).attempt.id;
        await persistence.work('apply', { kind: 'pause', taskId: id, revision: (await persistence.work('task', id))!.revision, commandId: randomUUID() });
        await persistence.work('abandon', claim);
      }
      const name = ['discover_tools', 'screen_observe', 'screen_act', 'ask_owner'][step]; assert.ok(name, 'A resource wait must not force another observe/model round trip.');
      const args = step === 0 ? { families: ['screen'] } : step === 1 ? { mode: 'interactive' } : step === 2 ? { observation: observed.observation, action: 'click', x: 10, y: 20 } : { question: 'Fixture complete.' };
      const id = randomUUID(), result: ModelAttempt = { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [{ id, name, arguments: args }],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
      attempts.set(request.id, result); return result;
    } };
    work = new WorkCoordinator(persistence, models, new LocalTools(directory, undefined, undefined,
      new ScreenTools('fixture.exe', new Desktop(), undefined, new ScreenActivity({ async render() {} }))), 1);
    work.on('fault', error => faults.push(error)); await work.initialize();
    await work.command({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Click the disposable fixture once.', model: 'fixture' });
    const deadline = Date.now() + 10000;
    while (!(await persistence.work('task', taskId))?.waitReason?.includes('release local resources')) { assert.ok(Date.now() < deadline, JSON.stringify({ calls, status: (await persistence.work('task', taskId))?.status })); assert.deepEqual(faults, []); await new Promise(done => setTimeout(done, 10)); }
    assert.ok(blocker);
    await persistence.work('observe', { id: randomUUID(), attemptId: blocker, outcome: 'succeeded', released: true, result: { fixture: true } });
    const waiting = (await persistence.work('task', taskId))!; await persistence.work('wake', taskId, waiting.revision); await work.refresh();
    while (calls < 4 || (await persistence.work('task', taskId))?.status !== 'waiting') { assert.ok(Date.now() < deadline, JSON.stringify({ calls, status: (await persistence.work('task', taskId))?.status })); assert.deepEqual(faults, []); await new Promise(done => setTimeout(done, 10)); }
    const acted = (await persistence.work('attempts', taskId)).find(attempt => attempt.adapter === 'screen_act');
    assert.equal(acted?.outcome, 'succeeded', JSON.stringify(acted?.result)); assert.equal(calls, 4); assert.deepEqual(requests, ['observe', 'click', 'observe']);
  } finally { await work?.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});


