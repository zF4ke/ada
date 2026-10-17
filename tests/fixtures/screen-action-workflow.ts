import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Persistence } from '../../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../../apps/server/src/work/tools.ts';
import { ScreenTools } from '../../apps/server/src/work/screen.ts';
import { ScreenActivity } from '../../apps/server/src/work/screen-feedback.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../../apps/server/src/work/process.ts';
import { resolveRetainedImages } from '../../apps/server/src/models/retained-images.ts';
import type { parseModelRequest } from '../../apps/server/src/models/request.ts';
import type { ModelAttempt, ModelState } from '../../packages/protocol/src/models.ts';

class Fixture extends WindowsProcess {
  value = 0; actions = 0; captures = 0;
  async run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ProcessOutcome> {
    signal.throwIfAborted(); assert.equal(await authorize(), true);
    const input = JSON.parse(request.input!.toString());
    let result: unknown;
    if (input.action === 'observe') {
      this.captures++;
      const canvas = createCanvas(200, 60), context = canvas.getContext('2d');
      context.fillStyle = `rgb(${this.value * 40},20,30)`; context.fillRect(0, 0, 200, 60);
      result = { observation: { window: 'fixture', focusedControl: 'button', pid: 100, processStartedAt: '2026-10-17T00:00:00Z',
        title: 'Disposable counter', observedAt: new Date().toISOString(), dpi: 96, bounds: { left: 0, top: 0, right: 200, bottom: 60 } },
        png: canvas.toBuffer('image/png').toString('base64'), scope: 'foreground-window-screen-rectangle' };
    } else {
      assert.equal(input.action, 'click'); assert.equal(input.x, 10); assert.equal(input.y, 10);
      this.actions++; this.value++;
      result = { accepted: true, effectMayHaveOccurred: true, goalVerified: false };
    }
    return { outcome: 'exited', started: true, released: true, exitCode: 0, stdout: JSON.stringify(result), stderr: '', outputBytes: 0, truncated: false };
  }
}
async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen workflow ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let work: WorkCoordinator | undefined;
  try {
    const fixture = new Fixture(), attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
    let calls = 0, verificationCount = 0, discovered = false;
    const configuration: ModelState = { configuration: { version: 1, selected: 'fixture', routes: [{ model: 'fixture', charging: 'free', providers: ['fixture'] }], embedding: null },
      catalog: [{ id: 'fixture', name: 'Fixture', observedAt: new Date().toISOString(), modalities: ['text', 'image'], endpoints: [], intelligence: null }], embeddingMetadata: null, configured: true, liveVerified: [] };
    const models = { state: () => configuration, cancel() {}, async attempt(id: string) { return attempts.get(id); }, async invoke(raw: unknown) {
      const request = raw as ReturnType<typeof parseModelRequest>; calls++;
      // Controlled decision latency, not a real model or a claim about a provider.
      await new Promise(done => setTimeout(done, 300));
      const last = [...request.messages].reverse().find(message => message.role === 'tool');
      const tool = last && typeof last.content === 'string' ? JSON.parse(last.content) : undefined;
      const result = tool?.result;
      let name: string, args: Record<string, unknown>;
      if (!discovered) { discovered = true; name = 'discover_tools'; args = { families: ['screen'] }; }
      else if (!result?.observation) { name = 'screen_observe'; args = { mode: 'interactive' }; }
      else {
        const imageMessage = [...request.messages].reverse().find(message => message.images?.length);
        assert.ok(imageMessage, 'Every input decision and final outcome needs actual retained pixels.');
        const [expanded] = await resolveRetainedImages([imageMessage], persistence, directory, new AbortController().signal);
        const image = Array.isArray(expanded!.content) ? expanded!.content.find(part => part.type === 'image_url') : undefined;
        assert.ok(image && image.type === 'image_url');
        const bitmap = await loadImage(image.image_url.url), canvas = createCanvas(200, 60), context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
        assert.equal(context.getImageData(0, 0, 1, 1).data[0], fixture.value * 40, 'Verify the actual current counter image before another input.'); verificationCount++;
        if (fixture.value === 4) { name = 'finish_task'; args = { outcome: 'completed', summary: 'Counter reached four; each frame verified.', files: [], evidence: [tool.operationId] }; }
        else { name = 'screen_act'; args = { observation: result.observation, action: 'click', x: 10, y: 10 }; }
      }
      const id = randomUUID();
      const attempt: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [{ id, name, arguments: args }],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
      attempts.set(request.id, attempt); return attempt;
    } };
    work = new WorkCoordinator(persistence, models, new LocalTools(directory, undefined, undefined,
      new ScreenTools('fixture.exe', fixture, undefined, new ScreenActivity({ async render() {} }))), 1);
    work.on('fault', error => faults.push(error)); await work.initialize();
    const started = performance.now(), taskId = randomUUID();
    await work.command({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Click the disposable counter four times. Verify every resulting frame.', model: 'fixture' });
    while ((await persistence.work('task', taskId))?.status !== 'completed') {
      assert.deepEqual(faults, []); assert.ok(performance.now() - started < 30000, 'Workflow exceeded its bound'); await new Promise(done => setTimeout(done, 10));
    }
    const history = await persistence.work('attempts', taskId);
    assert.equal(fixture.actions, 4); assert.equal(fixture.value, 4); assert.equal(verificationCount, 5); assert.equal(fixture.captures, 5);
    assert.equal(history.filter(attempt => attempt.adapter === 'screen_act' && attempt.outcome === 'succeeded').length, 4);
    console.log(JSON.stringify({ elapsedMs: Math.round(performance.now() - started), modelCalls: calls, acceptedActions: fixture.actions,
      verifiedFrames: verificationCount, captures: fixture.captures, refusals: history.filter(attempt => attempt.outcome !== 'succeeded').length,
      fakeModelDelayMs: 300, fakeAdapter: true, ownerInput: false }));
  } finally { await work?.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
