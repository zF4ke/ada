import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ToolSchema } from '../models/request.ts';
import type { ToolExecution } from './tools.ts';
import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { BackgroundWorkspace, type BackgroundReply } from './background-workspace.ts';

const text = { type: 'string' }, coordinate = { type: 'integer', minimum: 0, maximum: 16384 };
export const backgroundTool: ToolSchema = { type: 'function', function: { name: 'background_workspace', description:
  'Experimental native Windows workspace while the owner uses the PC. Never switches desktops, injects system input or moves the owner cursor. Launch only Chrome/Edge with a fresh private profile, or a task-local disposable program. Native Discord and other unqualified installed launchers are refused. Reuse the returned workspace; list its windows, observe one, then input with that exact fresh observation and window. Coordinates are pixels relative to the captured window. inspect returns scoped accessibility bounds in screen pixels. UI Automation and window messages have app-specific limits; accepted dispatch is not a verified result. Input returns a fresh image and observation when capture succeeds. Verify that returned state before another call; use observe only when a fresh frame is still needed, and inspect for accessibility details. No modifier chords, clipboard or real hover. Drag remains unqualified. Close/Stop releases workspace children. Call alone.', parameters: {
    type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { enum: ['launch', 'windows', 'observe', 'inspect', 'input', 'close'] }, workspace: text, executable: text, arguments: { type: 'array', items: text, maxItems: 100 }, cwd: text,
      window: text, observation: text, input: { enum: ['click', 'doubleClick', 'rightClick', 'text', 'key', 'scroll', 'selectAll'] }, x: coordinate, y: coordinate, text: { type: 'string', maxLength: 16000 }, key: text, delta: { type: 'integer', minimum: -1200, maximum: 1200 },
    } } } };

/** Task ownership outlives an admitted call. Pause, Stop and runtime shutdown close the worker. */
export class BackgroundTools {
  private sessions = new Map<string, { worker: BackgroundWorkspace; workspace: string }>();
  constructor(private readonly directory: string, private readonly create = () => new BackgroundWorkspace()) {}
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
      content: { kind: 'asset', name: 'Private workspace window', mediaType: 'image/png', ...asset, purpose: 'Private workspace application content. Capture rendering must be checked against changing application state.' }, links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
    signal.throwIfAborted();
    return { workspace: reply.workspace, ...metadata, image: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } };
  }
  async execute(persistence: Persistence, task: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Private workspace operation stopped.' } };
    const action = String(args.action);
    if (action === 'close') { await this.closeTask(task); return { outcome: 'succeeded', released: true, value: { closed: true } }; }
    let session = this.sessions.get(task);
    if (action === 'launch') {
      if (typeof args.executable !== 'string' || !isAbsolute(args.executable) || typeof args.cwd !== 'string' || !isAbsolute(args.cwd) || !Array.isArray(args.arguments)) throw new Error('Supply the absolute executable, working directory and arguments.');
      const executable = await realpath(args.executable), taskRoot = await realpath(join(this.directory, 'workspaces', task));
      const path = relative(taskRoot, executable);
      if (!['chrome.exe', 'msedge.exe'].includes(basename(executable).toLowerCase()) && (!path || path.startsWith('..') || isAbsolute(path))) throw new Error('This installed application has no qualified private launcher. Use an isolated Chrome/Edge profile or a task-local disposable program.');
      if (!session) {
        const worker = this.create();
        try { const identity = await worker.request('identity', {}, signal); session = { worker, workspace: identity.workspace }; this.sessions.set(task, session); }
        catch (error) { await worker.close(); throw error; }
      }
      if (args.workspace !== undefined && args.workspace !== session.workspace) throw new Error('The private workspace changed. Use its current identity.');
      const result = await session.worker.launch(executable, args.arguments as string[], args.cwd, join(this.directory, 'workspaces', task, '.ada-background'), signal);
      return { outcome: 'succeeded', released: true, value: { workspace: result.workspace, ...result.value, goalVerified: false } };
    }
    if (!session || args.workspace !== session.workspace) throw new Error('Launch a private workspace first, then use its returned identity.');
    if (!['windows', 'observe', 'inspect', 'input'].includes(action)) throw new Error('Unknown private workspace action.');
    if (action !== 'windows' && typeof args.window !== 'string') throw new Error('Choose a window from this workspace.');
    if (action === 'input' && (!args.observation || typeof args.x !== 'number' || typeof args.y !== 'number' || !args.input)) throw new Error('Input needs a fresh observation, window, input action and coordinates.');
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
      } catch { return { outcome: 'uncertain', released: true, value: { workspace: session.workspace, ...result.value, capture: 'unavailable', goalVerified: false, retryGuidance: 'Input may have taken effect. Observe again without replaying the action.' } }; }
    }
    return { outcome: 'succeeded', released: true, value: { workspace: result.workspace, ...result.value } };
  }
}
