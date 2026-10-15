import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { WindowsProcess } from './process.ts';
import type { ToolExecution } from './tools.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { SharedScreen } from './shared-screen.ts';
import { validateScreenInput } from './screen-input.ts';
import { screenObservationRequest } from './screen-target.ts';
import { ScreenWindowSelections, type ScreenWindow } from './screen-windows.ts';

type WindowObservation = { window: string; focusedControl: string; pid: number; processStartedAt: string; title: string; observedAt: string; dpi: number; bounds: { left: number; top: number; right: number; bottom: number } };
export { screenTools, screenToolNames } from './screen-schema.ts';
export class ScreenTools {
  private readonly observations = new Map<string, { id: string; value: WindowObservation }>();
  private readonly windows = new ScreenWindowSelections();
  constructor(private readonly helper = join(__dirname, 'AdaScreen.exe'), private readonly processes = new WindowsProcess(undefined, 32_000_000), private readonly shared = new SharedScreen()) {}
  retainOnly(taskIds: Set<string>) { for (const id of this.observations.keys()) if (!taskIds.has(id)) this.observations.delete(id); this.windows.retainOnly(taskIds); }
  async execute(persistence: Persistence, directory: string, taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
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
    if (name === 'screen_act') {
      if (!previous || previous.id !== args.observation) throw new Error('Observe the screen again before acting.');
      validateScreenInput(args);
    }
    this.observations.delete(taskId);
    const request = name === 'screen_windows' ? { action: 'windows' } : name === 'screen_observe'
      ? { ...screenObservationRequest(directory, args.target, args.target === 'window' ? this.windows.get(taskId, args.windowId) : undefined), ...(args.includeAccessibility === true ? { includeAccessibility: true } : {}) }
      : { ...args, observation: previous!.value };
    const result = await this.processes.run({ attempt: attemptId, executable: this.helper, arguments: [], cwd: dirname(this.helper), input: Buffer.from(JSON.stringify(request)) }, signal, authorize);
    if (!result.released) return { outcome: 'uncertain', released: false, value: { error: 'Screen adapter cleanup is unconfirmed.' } };
    if (result.outcome !== 'exited' || result.truncated) return { outcome: name === 'screen_act' && result.started ? 'uncertain' : signal.aborted ? 'cancelled' : 'failed', released: true,
      value: { error: result.error ?? 'Screen operation did not return a complete observation.', effectMayHaveOccurred: name === 'screen_act' && result.started } };
    let value: { observation?: WindowObservation; windows?: ScreenWindow[]; truncated?: boolean; accessibility?: unknown; png?: string; scope?: string; error?: string; effectMayHaveOccurred?: boolean; accepted?: boolean };
    try { value = JSON.parse(result.stdout); }
    catch { return { outcome: name === 'screen_act' ? 'uncertain' : 'failed', released: true, value: { error: 'Invalid screen adapter response.' } }; }
    if (result.exitCode !== 0 || value.error) return { outcome: value.effectMayHaveOccurred ? 'uncertain' : 'failed', released: true, value };
    if (name === 'screen_windows') return { outcome: 'succeeded', released: true, value: { windows: this.windows.replace(taskId, value.windows!), truncated: Boolean(value.truncated) } };
    if (name === 'screen_act') return { outcome: value.accepted ? 'succeeded' : 'uncertain', released: true, value: { ...value, goalVerified: false } };
    if (!value.observation || !value.png || value.scope !== 'foreground-window-screen-rectangle') throw new Error('Missing screen capture metadata.');
    signal.throwIfAborted();
    const id = randomUUID(), assets = new KnowledgeAssets(directory, persistence), asset = await assets.stage(Buffer.from(value.png, 'base64'));
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation',
      text: JSON.stringify({ scope: value.scope, ...value.observation, ...(value.accessibility ? { accessibility: value.accessibility } : {}) }), occurredAt: value.observation.observedAt, external: { namespace: `ada/screen/${taskId}`, id } } });
    const [image] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', name: value.observation.title || 'Foreground window', mediaType: 'image/png', ...asset, purpose: `${value.scope} at ${value.observation.observedAt}; physical pixels, may include occluding windows` },
      links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
    this.observations.set(taskId, { id, value: value.observation });
    return { outcome: 'succeeded', released: true, value: { observation: id, ...value.observation, scope: value.scope,
      ...(value.accessibility ? { accessibility: value.accessibility } : {}), image: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } } };
  }
}
