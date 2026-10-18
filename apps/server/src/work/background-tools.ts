import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ToolSchema } from '../models/request.ts';
import type { ToolExecution } from './tools.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { BackgroundWorkspace, type BackgroundReply } from './background-workspace.ts';
import type { ScreenWindow } from './screen-windows.ts';
import type { Resource } from '../../../../packages/protocol/src/work.ts';

const text = { type: 'string' }, coordinate = { type: 'integer', minimum: 0, maximum: 16384 };
export const backgroundTool: ToolSchema = { type: 'function', function: { name: 'background_workspace', description:
  'Native Windows workspace while the owner uses the PC. Attach an existing application using its task-scoped windowId from screen_windows, or launch Chrome/Edge or VS Code with a fresh private profile, or a task-local disposable program. Private VS Code uses a separate extensions directory with extensions disabled. Attachment controls that selected window and its owned dialogs; closing the workspace detaches without closing the application. Launching owns and releases its child processes. Reuse the returned workspace and window identities. Observe before input. Coordinates are pixels relative to the captured window. inspect returns scoped control identities, screen bounds and supported accessibility actions. Prefer a supported control action to coordinates, key sequences or changing applications. setValue replaces the whole value. Use the fresh observation plus control for accessibility actions; coordinates are unnecessary for these. Input returns a fresh image when capture succeeds. Verify its state before another action. Accepted dispatch is not a verified result. No desktop switching or global input. Chords, clipboard, real hover and drag remain unavailable here. Call alone.', parameters: {
    type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { enum: ['launch', 'attach', 'windows', 'observe', 'inspect', 'input', 'close'] }, windowId: text, workspace: text, executable: text, arguments: { type: 'array', items: text, maxItems: 100 }, cwd: text,
      window: text, observation: text, input: { enum: ['click', 'doubleClick', 'rightClick', 'text', 'key', 'scroll', 'selectAll', 'invoke', 'setValue', 'toggle', 'select', 'expand', 'collapse', 'scrollIntoView', 'scrollControl', 'setRangeValue'] }, delivery: { enum: ['auto', 'windowMessage'], description: 'Use windowMessage for a coordinate action when observed state proves the automatic accessibility operation had no effect. Never replay an uncertain operation.' }, control: text, value: { type: 'number' }, horizontal: { enum: ['none', 'back', 'forward', 'pageBack', 'pageForward'] }, vertical: { enum: ['none', 'back', 'forward', 'pageBack', 'pageForward'] }, x: coordinate, y: coordinate, text: { type: 'string', maxLength: 16000 }, key: text, delta: { type: 'integer', minimum: -1200, maximum: 1200 },
    } } } };

/** Task ownership outlives an admitted call. Pause, Stop and runtime shutdown close the worker. */
export class BackgroundTools {
  private sessions = new Map<string, { worker: BackgroundWorkspace; workspace: string; mode: 'private' | 'existing'; selection?: ScreenWindow }>();
  constructor(private readonly directory: string, private readonly create = (mode: 'private' | 'existing') => new BackgroundWorkspace(undefined, 10000, mode),
    private readonly select: (task: string, id: unknown) => ScreenWindow = () => { throw new Error('Choose a window from this task\'s latest screen_windows result.'); }) {}
  resources(task: string, args: Record<string, unknown>): Resource[] {
    const selection = args.action === 'attach' ? this.select(task, args.windowId) : this.sessions.get(task)?.selection;
    return selection ? [{ key: `application/${selection.pid}/${selection.processStartedAt}`, mode: 'write' }] : [];
  }
  async closeTask(task: string) { const session = this.sessions.get(task); await session?.worker.close(); if (this.sessions.get(task) === session) this.sessions.delete(task); }
  async close() { await Promise.all([...this.sessions.keys()].map(task => this.closeTask(task))); }
  async retain(tasks: Set<string>) { await Promise.all([...this.sessions.keys()].filter(task => !tasks.has(task)).map(task => this.closeTask(task))); }
  private async retainFrame(persistence: Persistence, task: string, reply: BackgroundReply, signal: AbortSignal) {
    const { png, ...metadata } = reply.value;
    if (typeof png !== 'string') throw new Error('No private workspace frame was returned.');
    signal.throwIfAborted();
    const asset = await new KnowledgeAssets(this.directory, persistence).stage(Buffer.from(png, 'base64'));
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: JSON.stringify({ workspace: reply.workspace, ...metadata }), occurredAt: String(metadata.observedAt), external: { namespace: `ada/background/${task}`, id: randomUUID() } } });
    const [image] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', name: metadata.scope === 'existing-application-window' ? 'Existing application window' : 'Private workspace window', mediaType: 'image/png', ...asset, purpose: 'Application content from the scoped background window. Check capture rendering against changing application state.' }, links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
    signal.throwIfAborted();
    return { workspace: reply.workspace, ...metadata, image: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } };
  }
  async execute(persistence: Persistence, task: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Private workspace operation stopped.' } };
    const action = String(args.action);
    if (action === 'close') { await this.closeTask(task); return { outcome: 'succeeded', released: true, value: { closed: true } }; }
    let session = this.sessions.get(task);
    if (action === 'attach') {
      const selection = this.select(task, args.windowId);
      if (session) throw new Error('Close the current workspace before attaching another application. Closing an attached workspace leaves its application running.');
      const worker = this.create('existing');
      try {
        const result = await worker.request('attach', selection, signal);
        session = { worker, workspace: result.workspace, mode: 'existing', selection }; this.sessions.set(task, session);
        return { outcome: 'succeeded', released: true, value: { workspace: result.workspace, ...result.value, ownsApplication: false } };
      } catch (error) { await worker.close(); throw error; }
    }
    if (action === 'launch') {
      if (session?.mode === 'existing') throw new Error('An attached workspace cannot launch applications. Use its existing windows, or close it before a separate launch.');
      if (typeof args.executable !== 'string' || !isAbsolute(args.executable) || typeof args.cwd !== 'string' || !isAbsolute(args.cwd) || !Array.isArray(args.arguments)) throw new Error('Supply the absolute executable, working directory and arguments.');
      const executable = await realpath(args.executable), taskRoot = await realpath(join(this.directory, 'workspaces', task));
      const path = relative(taskRoot, executable);
      if (!['chrome.exe', 'msedge.exe', 'code.exe'].includes(basename(executable).toLowerCase()) && (!path || path.startsWith('..') || isAbsolute(path))) throw new Error('This installed application has no qualified private launcher. Find and attach its existing window through screen_windows, then try its accessibility controls. Use brief native screen interaction if that operation needs foreground input. A browser version is the last resort.');
      if (!session) {
        const worker = this.create('private');
        try { const identity = await worker.request('identity', {}, signal); session = { worker, workspace: identity.workspace, mode: 'private' }; this.sessions.set(task, session); }
        catch (error) { await worker.close(); throw error; }
      }
      if (args.workspace !== undefined && args.workspace !== session.workspace) throw new Error('The private workspace changed. Use its current identity.');
      const result = await session.worker.launch(executable, args.arguments as string[], args.cwd, join(this.directory, 'workspaces', task, '.ada-background'), signal);
      return { outcome: 'succeeded', released: true, value: { workspace: result.workspace, ...result.value, goalVerified: false } };
    }
    if (!session || args.workspace !== session.workspace) throw new Error('Launch a private workspace first, then use its returned identity.');
    if (!['windows', 'observe', 'inspect', 'input'].includes(action)) throw new Error('Unknown private workspace action.');
    if (action !== 'windows' && typeof args.window !== 'string') throw new Error('Choose a window from this workspace.');
    const semantic = ['invoke', 'setValue', 'toggle', 'select', 'expand', 'collapse', 'scrollIntoView', 'scrollControl', 'setRangeValue'].includes(String(args.input));
    if (action === 'input' && (!args.observation || !args.input || (semantic ? typeof args.control !== 'string' : typeof args.x !== 'number' || typeof args.y !== 'number'))) throw new Error('Input needs a fresh observation and window, with an inspected control or coordinates for that action.');
    if (action === 'input' && args.input === 'setRangeValue' && (typeof args.value !== 'number' || !Number.isFinite(args.value))) throw new Error('A range change needs a finite value.');
    const operation = action === 'observe' ? 'capture' : action === 'input' ? 'act' : action;
    let result: BackgroundReply;
    try { result = await session.worker.request(operation, { ...args, action: args.input }, signal); }
    catch (error) {
      if (signal.aborted || session.worker.isClosed()) {
        try { await this.closeTask(task); }
        catch { return { outcome: 'uncertain', released: false, value: { error: 'Private workspace cleanup is not confirmed.', effectMayHaveOccurred: true, goalVerified: false } }; }
      }
      if (action !== 'input') throw error;
      return { outcome: 'uncertain', released: true, value: { workspace: session.workspace, effectMayHaveOccurred: true, goalVerified: false, error: error instanceof Error ? error.message : 'Private input was not confirmed.', retryGuidance: 'Inspect current state before repeating input.' } };
    }
    if (action === 'observe') return { outcome: 'succeeded', released: true, value: await this.retainFrame(persistence, task, result, signal) };
    if (action === 'input') {
      try {
        await delay(150, undefined, { signal }); if (!await authorize()) throw new Error('Task no longer authorizes capture.');
        const frame = await session.worker.request('capture', { window: args.window }, signal);
        return { outcome: 'succeeded', released: true, value: { ...result.value, ...await this.retainFrame(persistence, task, frame, signal), capture: 'captured', goalVerified: false } };
      } catch {
        if (!signal.aborted && !session.worker.isClosed() && await authorize()) {
          try {
            const inspected = await session.worker.request('inspect', { window: args.window }, signal);
            return { outcome: 'succeeded', released: true, value: { workspace: session.workspace, ...result.value, ...inspected.value,
              capture: 'unavailable', goalVerified: false, retryGuidance: 'Input was accepted. Inspect this fresh accessibility state before another action. Do not repeat the input to recover an image.' } };
          } catch { /* Preserve the accepted input even when both observation methods fail. */ }
        }
        return { outcome: result.value.accepted === true ? 'succeeded' : 'uncertain', released: true, value: { workspace: session.workspace, ...result.value, capture: 'unavailable', goalVerified: false, retryGuidance: 'Input may have taken effect. Inspect accessibility state or observe again without replaying the action.' } };
      }
    }
    return { outcome: 'succeeded', released: true, value: { workspace: result.workspace, ...result.value } };
  }
}
