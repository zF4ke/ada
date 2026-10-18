import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WindowsProcess } from './process.ts';
import type { ToolExecution } from './tools.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { SharedScreen } from './shared-screen.ts';
import { validateScreenInput } from './screen-input.ts';
import { screenObservationRequest } from './screen-target.ts';
import { ScreenWindowSelections, type ScreenWindow } from './screen-windows.ts';
import { NativeScreenIndicator, ScreenActivity, type ScreenFeedback } from './screen-feedback.ts';
import { runBriefScreen } from './screen-brief.ts';

type WindowObservation = { window: string; focusedControl: string; pid: number; processStartedAt: string; title: string; observedAt: string; dpi: number; bounds: { left: number; top: number; right: number; bottom: number } };
type ScreenMode = 'passive' | 'interactive' | 'brief';
type Capture = { observation?: WindowObservation; png?: string; scope?: string; accessibility?: unknown; selection?: ScreenWindow; interaction?: unknown };
export type ScreenAcceptance = (captureAttemptId: string) => Promise<void>;
export const screenActionCapturePolicy = { settleMs: 150, timeoutMs: 2000 } as const;
export { screenTools, screenToolNames } from './screen-schema.ts';
export class ScreenTools {
  private readonly observations = new Map<string, { id: string; value: WindowObservation; interactive: boolean; mode: ScreenMode; selection?: ScreenWindow }>();
  private readonly refusals = new Map<string, Map<string, { stateToken: string; error: string }>>();
  private readonly windows = new ScreenWindowSelections();
  constructor(private readonly helper = join(__dirname, 'AdaScreen.exe'), private readonly processes = new WindowsProcess(undefined, 32_000_000), private readonly shared = new SharedScreen(), private readonly feedback: ScreenFeedback = new ScreenActivity(new NativeScreenIndicator(helper))) {}
  async retainOnly(taskIds: Set<string>) { for (const id of this.observations.keys()) if (!taskIds.has(id)) this.observations.delete(id); for (const id of this.refusals.keys()) if (!taskIds.has(id)) this.refusals.delete(id); this.windows.retainOnly(taskIds); await this.feedback.retainOnly(taskIds); }
  async taskState(taskId: string, running: boolean, waiting: boolean, waitingForResources = false) {
    if (!running || waiting && !waitingForResources) this.observations.delete(taskId);
    try { await this.feedback.taskState(taskId, running, waiting); }
    catch { await this.feedback.close().catch(() => {}); }
  }
  close() { return this.feedback.close(); }
  ownerResponded(taskId: string) { this.refusals.delete(taskId); this.observations.delete(taskId); }
  selectedWindow(taskId: string, id: unknown) { return this.windows.get(taskId, id); }
  async recover(acceptance: unknown): Promise<ToolExecution | undefined> {
    const receipt = acceptance as { accepted?: boolean; capture?: { attemptId?: string } } | null;
    if (receipt?.accepted !== true || !receipt.capture?.attemptId) return;
    const released = await this.processes.probeReleased(receipt.capture.attemptId);
    return { outcome: released ? 'succeeded' : 'uncertain', released, value: { ...receipt, goalVerified: false,
      capture: { ...receipt.capture, status: 'unavailable', error: 'Restart interrupted post-input capture. The accepted input was not replayed. Observe again before acting.' } } };
  }
  async execute(persistence: Persistence, directory: string, taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, accepted?: ScreenAcceptance): Promise<ToolExecution> {
    if (name === 'observe_shared_screen') {
      if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'Screen observation stopped.' } };
      const { share, frame } = await this.shared.observe(signal);
      const { jpeg, ...timing } = frame;
      signal.throwIfAborted();
      const asset = await new KnowledgeAssets(directory, persistence).stage(Buffer.from(jpeg, 'base64'));
      signal.throwIfAborted();
      if (this.shared.state()?.id !== share.id) throw new Error('Screen sharing stopped.');
      const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation',
        text: JSON.stringify({ share, ...timing }), occurredAt: frame.presentedAt, external: { namespace: `ada/shared-screen/${taskId}`, id: frame.requestId } } });
      const [image] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'asset', name: share.name, mediaType: 'image/jpeg', ...asset, purpose: `Owner-selected ${share.kind}; frame presented ${frame.presentedAt}; observation only, not input coordinates` },
        links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
      return { outcome: 'succeeded', released: true, value: { share, ...timing, image: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } } };
    }
    const previous = this.observations.get(taskId);
    signal.throwIfAborted();
    if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'Screen operation stopped.' } };
    if (name === 'screen_act') {
      if (!previous || previous.id !== args.observation) throw new Error('Observe the screen again before acting.');
      if (!previous.interactive) throw new Error('A passive observation cannot authorize input. Obtain an explicitly authorized interactive observation first.');
      validateScreenInput(args);
      if (previous.mode === 'brief' && args.action === 'type' && String(args.text).length > 256) throw new Error('Brief typing is limited to 256 characters. Prefer an inspected accessibility value change for longer text.');
    }
    this.observations.delete(taskId);
    const request = name === 'screen_windows' ? { action: 'windows' } : name === 'screen_observe'
      ? { ...screenObservationRequest(directory, args.target, args.target === 'window' ? this.windows.get(taskId, args.windowId) : undefined, args.mode), ...(args.includeAccessibility === true ? { includeAccessibility: true } : {}) }
      : { ...args, observation: previous!.value, ...(previous!.mode === 'brief' ? { mode: 'brief', selection: previous!.selection } : {}) };
    const brief = 'mode' in request && request.mode === 'brief';
    const observationTarget = name === 'screen_observe' ? JSON.stringify({ target: 'target' in request ? request.target : undefined,
      window: 'selection' in request ? request.selection?.window : undefined, mode: 'mode' in request ? request.mode : undefined }) : undefined;
    const refused = observationTarget ? this.refusals.get(taskId)?.get(observationTarget) : undefined;
    if (observationTarget && refused) {
      const probe = await this.processes.run({ attempt: randomUUID(), executable: this.helper, arguments: [], cwd: dirname(this.helper), input: Buffer.from(JSON.stringify({ ...request, action: 'state' })) }, signal, authorize);
      if (!probe.released) return { outcome: 'uncertain', released: false, value: { error: 'Screen adapter state-probe cleanup is unconfirmed.' } };
      let stateToken: string | undefined;
      try { if (probe.released && probe.outcome === 'exited' && probe.exitCode === 0 && !probe.truncated) stateToken = JSON.parse(probe.stdout).stateToken; } catch {}
      if (!stateToken || stateToken === refused.stateToken) return { outcome: signal.aborted ? 'cancelled' : 'failed', released: probe.released, value: {
        error: refused.error, deferred: true, retryAfter: 'desktop-state-change-or-owner-response', capturePerformed: false, focusMayHaveChanged: false,
      } };
      this.refusals.get(taskId)?.delete(observationTarget);
    }
    const deadline = !brief && name === 'screen_observe' ? AbortSignal.timeout(5000) : undefined;
    if (brief) await this.feedback.taskState(taskId, false, false).catch(() => {});
    if (name === 'screen_act' && !brief) {
      const bounds = previous!.value.bounds;
      const point = ['click', 'move', 'scroll', 'drag'].includes(String(args.action)) && Number(args.x) < bounds.right - bounds.left && Number(args.y) < bounds.bottom - bounds.top
        ? { x: bounds.left + Number(args.x), y: bounds.top + Number(args.y) } : undefined;
      await this.feedback.show(taskId, { phase: 'acting', bounds, point });
      signal.throwIfAborted();
    }
    const command = { attempt: attemptId, executable: this.helper, arguments: [], cwd: dirname(this.helper) };
    const result = brief ? await runBriefScreen(this.processes, command, directory, taskId, request, signal, authorize)
      : await this.processes.run({ ...command, input: Buffer.from(JSON.stringify({ ...request, ...(name === 'screen_act' ? { feedbackVisible: true } : {}) })) }, deadline ? AbortSignal.any([signal, deadline]) : signal, authorize);
    if (name === 'screen_act' && !brief) {
      if (signal.aborted) await this.feedback.taskState(taskId, false, false).catch(() => {});
      else await this.feedback.show(taskId, { phase: 'thinking', bounds: previous!.value.bounds }).catch(() => {});
    }
    const unconfirmed = brief ? { interaction: { mode: 'brief', restoration: { status: 'unconfirmed', focusRestored: false, pointerRestored: false } } } : {};
    if ('cancellationFailed' in result && result.cancellationFailed) return { outcome: 'uncertain', released: result.released, value: {
      error: 'The brief interaction could not receive cancellation. Inspect the application state before any further input.', effectMayHaveOccurred: name === 'screen_act' && result.started, ...unconfirmed } };
    if (!result.released) return { outcome: 'uncertain', released: false, value: { error: 'Screen adapter cleanup is unconfirmed.', ...unconfirmed } };
    if (deadline?.aborted && !signal.aborted) return { outcome: 'failed', released: true, value: { error: 'The app did not respond to the screen request within five seconds. No input was performed. Refresh the window inventory before retrying.', focusMayHaveChanged: true, effectMayHaveOccurred: false } };
    if (result.outcome !== 'exited' || result.truncated) return { outcome: name === 'screen_act' && result.started ? 'uncertain' : signal.aborted ? 'cancelled' : 'failed', released: true,
      value: { error: result.error ?? 'Screen operation did not return a complete observation.', effectMayHaveOccurred: name === 'screen_act' && result.started, ...unconfirmed } };
    let value: Capture & { windows?: ScreenWindow[]; truncated?: boolean; error?: string; effectMayHaveOccurred?: boolean; accepted?: boolean; stateToken?: string; deferred?: boolean };
    try { value = JSON.parse(result.stdout); }
    catch { return { outcome: name === 'screen_act' ? 'uncertain' : 'failed', released: true, value: { error: 'Invalid screen adapter response.', ...unconfirmed } }; }
    if (result.exitCode !== 0 || value.error) {
      if (observationTarget && value.stateToken && value.error) {
        const refusals = this.refusals.get(taskId) ?? new Map();
        refusals.set(observationTarget, { stateToken: value.stateToken, error: value.error }); this.refusals.set(taskId, refusals);
      }
      const { stateToken, ...visible } = value;
      return { outcome: value.effectMayHaveOccurred ? 'uncertain' : 'failed', released: true, value: { ...visible, ...(observationTarget && stateToken ? { deferred: true, retryAfter: 'desktop-state-change-or-owner-response' } : {}) } };
    }
    if (name === 'screen_windows') return { outcome: 'succeeded', released: true, value: { windows: this.windows.replace(taskId, value.windows!), truncated: Boolean(value.truncated) } };
    if (name === 'screen_act') {
      if (!value.accepted) return { outcome: 'uncertain', released: true, value: { ...value, goalVerified: false } };
      if (brief) {
        let checkpointed = !accepted;
        const receipt = { accepted: true, effectMayHaveOccurred: true, goalVerified: false, interaction: value.interaction ?? unconfirmed.interaction };
        try {
          await accepted?.(attemptId); checkpointed = true;
          const retained = await this.retainCapture(persistence, directory, taskId, value, 'brief', signal, attemptId);
          return { outcome: 'succeeded', released: true, value: { ...receipt, ...retained, capture: { status: 'captured', attemptId } } };
        } catch {
          this.observations.delete(taskId);
          return { outcome: checkpointed ? 'succeeded' : 'uncertain', released: true, value: { ...receipt, capture: { status: 'unavailable', attemptId,
            error: 'Input was accepted and the brief interaction ended. Inspect fresh state before another action. Do not replay the input to recover a screenshot.' } } };
        }
      }
      return this.afterInput(persistence, directory, taskId, previous!.value, signal, authorize, accepted);
    }
    const retained = await this.retainCapture(persistence, directory, taskId, value, brief ? 'brief' : args.mode === 'interactive' ? 'interactive' : 'passive', signal);
    if (observationTarget) this.refusals.get(taskId)?.delete(observationTarget);
    return { outcome: 'succeeded', released: true, value: retained };
  }
  private async retainCapture(persistence: Persistence, directory: string, taskId: string, value: Capture, mode: ScreenMode, signal: AbortSignal, afterInput?: string) {
    if (!value.observation || !value.png || value.scope !== 'foreground-window-screen-rectangle') throw new Error('Missing screen capture metadata.');
    if (mode === 'brief' && (!value.selection || value.selection.window !== value.observation.window || value.selection.pid !== value.observation.pid ||
      value.selection.processStartedAt !== value.observation.processStartedAt || typeof value.selection.executable !== 'string' || !value.selection.executable)) throw new Error('Missing brief target identity.');
    signal.throwIfAborted();
    const id = randomUUID(), assets = new KnowledgeAssets(directory, persistence), asset = await assets.stage(Buffer.from(value.png, 'base64'));
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation',
      text: JSON.stringify({ scope: value.scope, ...value.observation, ...(afterInput ? { afterInputCapture: afterInput } : {}), ...(value.accessibility ? { accessibility: value.accessibility } : {}), ...(value.interaction ? { interaction: value.interaction } : {}) }), occurredAt: value.observation.observedAt, external: { namespace: `ada/screen/${taskId}`, id } } });
    const [image] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', name: value.observation.title || 'Foreground window', mediaType: 'image/png', ...asset, purpose: `${value.scope} at ${value.observation.observedAt}; physical pixels, may include occluding windows` },
      links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
    signal.throwIfAborted();
    if (mode === 'interactive') await this.feedback.show(taskId, { phase: 'thinking', bounds: value.observation.bounds });
    signal.throwIfAborted();
    this.observations.set(taskId, { id, value: value.observation, interactive: mode !== 'passive', mode, selection: value.selection });
    return { observation: id, ...value.observation, scope: value.scope,
      ...(value.accessibility ? { accessibility: value.accessibility } : {}), ...(value.interaction ? { interaction: value.interaction } : {}), image: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } };
  }
  private async afterInput(persistence: Persistence, directory: string, taskId: string, previous: WindowObservation, signal: AbortSignal, authorize: () => Promise<boolean>, accepted?: ScreenAcceptance): Promise<ToolExecution> {
    const attemptId = randomUUID(), started = Date.now();
    const receipt = { accepted: true, effectMayHaveOccurred: true, goalVerified: false };
    let released = true, checkpointed = !accepted;
    const deadline = AbortSignal.timeout(screenActionCapturePolicy.timeoutMs), captureSignal = AbortSignal.any([signal, deadline]);
    try {
      await accepted?.(attemptId); checkpointed = true;
      await delay(screenActionCapturePolicy.settleMs, undefined, { signal: captureSignal });
      if (!await authorize()) throw new Error('Task no longer authorizes capture.');
      captureSignal.throwIfAborted();
      released = false;
      const result = await this.processes.run({ attempt: attemptId, executable: this.helper, arguments: [], cwd: dirname(this.helper),
        input: Buffer.from(JSON.stringify({ action: 'observe', target: 'foreground', mode: 'passive', afterInput: previous })) }, captureSignal, authorize);
      released = result.released;
      if (!released || result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated) throw new Error('Post-input capture did not return a complete, released frame.');
      captureSignal.throwIfAborted();
      const value = JSON.parse(result.stdout) as Capture;
      const current = value.observation, observed = Date.parse(current?.observedAt ?? '');
      if (!current || current.window !== previous.window || current.pid !== previous.pid || current.processStartedAt !== previous.processStartedAt ||
          !Number.isFinite(observed) || observed < started || observed > Date.now() + 1000) throw new Error('Post-input target or frame timing changed.');
      if (!await authorize()) throw new Error('Task no longer authorizes this observation.');
      const retained = await this.retainCapture(persistence, directory, taskId, value, 'interactive', captureSignal, attemptId);
      return { outcome: 'succeeded', released: true, value: { ...receipt, ...retained, capture: { status: 'captured', attemptId, elapsedMs: Date.now() - started, settleMs: screenActionCapturePolicy.settleMs } } };
    } catch {
      this.observations.delete(taskId);
      if (signal.aborted) await this.feedback.taskState(taskId, false, false).catch(() => {});
      return { outcome: released && checkpointed ? 'succeeded' : 'uncertain', released, value: { ...receipt, capture: { status: 'unavailable', attemptId,
        elapsedMs: Date.now() - started, error: 'Input was accepted. A fresh frame is unavailable. Do not replay the input to recover a screenshot; observe again before acting.' } } };
    }
  }
}
