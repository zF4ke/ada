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
import { WindowsProcess, type ProcessOutcome } from '../apps/server/src/work/process.ts';

for (const adapter of ['screen_act', 'find_application']) for (const intent of ['pause', 'stop'] as const) for (const released of [true, false])
test(`${adapter} restart ${released ? 'settles proven cleanup' : 'preserves missing cleanup proof'} without replay or overriding ${intent}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen recovery ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let work: WorkCoordinator | undefined;
  try {
    const taskId = randomUUID(); await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, model: 'fixture', goal: 'Disposable interrupted computer operation.' });
    const claim = (await persistence.work('claim'))!;
    const attempt = (await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter, request: {}, resources: [{ key: 'local', mode: 'write' }] }, randomUUID())).attempt;
    await persistence.work('markSent', claim, attempt.id);
    const captureId = randomUUID();
    if (adapter === 'screen_act') await persistence.work('recordScreenInput', taskId, attempt.id, captureId);
    await persistence.work('apply', { kind: intent, taskId, commandId: randomUUID(), revision: (await persistence.work('task', taskId))!.revision });
    const probes: string[] = [];
    class Cleanup extends WindowsProcess {
      override async probeReleased(id: string) { probes.push(id); return released; }
      override async run(): Promise<ProcessOutcome> { throw new Error('Recovery must not dispatch any input, capture or lookup.'); }
    }
    const processes = new Cleanup();
    const tools = new LocalTools(directory, processes, undefined, new ScreenTools('fixture.exe', processes, undefined, new ScreenActivity({ async render() {} })));
    work = new WorkCoordinator(persistence, { cancel() {}, async attempt() { return undefined; }, async invoke() { throw new Error('Paused or stopped work must not invoke a model.'); } }, tools, 1);
    await work.initialize();
    const recovered = (await persistence.work('attempt', attempt.id))!, task = (await persistence.work('task', taskId))!;
    assert.equal(recovered.released, released); assert.equal(recovered.outcome, released ? adapter === 'screen_act' ? 'succeeded' : 'failed' : 'uncertain');
    assert.equal(task.intent, intent); assert.equal((await persistence.work('attempts', taskId)).length, 1);
    assert.deepEqual(probes, [adapter === 'screen_act' ? captureId : attempt.id]);
    if (adapter === 'screen_act') assert.equal((recovered.result as { accepted: boolean }).accepted, true);
  } finally { await work?.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
