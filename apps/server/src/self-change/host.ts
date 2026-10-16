import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { startServer } from '../http.ts';
import { RuntimeReleases, sameRelease, type RuntimeSwitch, type ReleaseReference } from './releases.ts';
import { requireCurrentBase } from './base.ts';
import { requireStorageProtection } from '../../../../packages/security/src/capability.ts';

type Server = Awaited<ReturnType<typeof startServer>>;
type Factory = typeof startServer;
const content = ({ target, expected, mode, reason }: RuntimeSwitch) => ({ target, expected, mode, reason });

/** The stable host owns replacement. Candidate modules never replace their own running stack. */
export class RuntimeHost {
  private server?: Server;
  private factory: Factory;
  private active: ReleaseReference | null = null;
  private timer?: ReturnType<typeof setInterval>;
  private switching?: Promise<void>;
  private closing = false;
  private failure?: Error;
  private suspended = false;
  private readonly releases: RuntimeReleases;
  constructor(private readonly directory: string, private readonly initial: Factory, private readonly changed: (server: Server) => Promise<void>,
    private readonly load: (root: string) => Factory = root => createRequire(__filename)(join(root, 'runtime-entry.cjs')).startServer,
    private readonly enginePoll?: (server: Server) => Promise<boolean>, private readonly onShutdown?: () => unknown) {
    this.factory = initial; this.releases = new RuntimeReleases(directory);
  }
  private factoryOptions() {
    return { suspended: true, ...(this.onShutdown ? { onShutdown: this.onShutdown } : {}) };
  }
  async start(options: { suspended?: boolean; initialOnly?: boolean } = {}) {
    this.suspended = options.suspended ?? false;
    const selection = options.initialOnly ? null : await this.releases.selection();
    try {
      if (selection?.current) {
        const interrupted = await this.releases.beginBoot(selection.current);
        if (sameRelease(interrupted, selection.current)) throw new Error('The previous attempt to start this runtime did not finish.');
        const verified = await this.releases.verify(selection.current);
        requireStorageProtection(this.directory, verified.release.metadata);
        if (verified.release.metadata.build.node !== process.version) throw new Error('This code release requires a different Node engine.');
        this.factory = this.load(verified.root); this.active = selection.current;
      }
      this.server = await this.factory(this.directory, this.factoryOptions());
    } catch (error) {
      if (!selection?.current) throw error;
      let prior = selection.previous ? await this.releases.verify(selection.previous) : null;
      if (prior) { try { requireStorageProtection(this.directory, prior.release.metadata); } catch { prior = null; } }
      this.factory = prior ? this.load(prior.root) : this.initial; this.active = prior ? selection.previous : null;
      this.server = await this.factory(this.directory, this.factoryOptions());
      await this.releases.select(this.active, selection.current, selection.checkpointId, 'Compatible version restored because the update could not start.');
    }
    await this.changed(this.server);
    if (!options.initialOnly) await this.releases.finishBoot();
    if (!this.suspended) this.server.resumeRuntime();
    this.timer = setInterval(() => void this.poll(), 500); this.timer.unref();
    return this.server;
  }
  resume() { this.server!.resumeRuntime(); this.suspended = false; }
  private async poll() {
    if (this.closing || this.switching || this.failure || this.suspended) return;
    this.switching = this.check().catch(error => {
      this.failure = error instanceof Error ? error : new Error('Runtime switching failed.');
      console.error(this.failure.message);
    }).finally(() => { this.switching = undefined; });
    await this.switching;
  }
  private async check() {
    if (await this.enginePoll?.(this.server!)) return;
    for (const { request, result } of await this.releases.switches()) {
      if (result || this.closing) continue;
      const selected = await this.releases.selection();
      if (selected && sameRelease(selected.current, request.target) && sameRelease(selected.previous, request.expected)) {
        await this.releases.settled(request.id, { status: 'adopted', checkpointId: selected.checkpointId }); continue;
      }
      const ready = request.taskId ? await this.server!.switchReady(request.taskId, request.id, content(request)) : 'ready';
      if (ready === 'waiting') continue;
      if (ready === 'rejected') { await this.releases.settled(request.id, { status: 'rejected', error: 'The task no longer authorizes this runtime switch.' }); continue; }
      await this.switch(request); return;
    }
  }
  private async switch(request: RuntimeSwitch) {
    const old = this.server!, oldFactory = this.factory, previous = this.active;
    let closed = false, replacement: Server | undefined, checkpointId: string | undefined;
    try {
      if (!sameRelease(request.expected, previous)) throw new Error('The runtime changed before this request reached its safe point.');
      const target = request.target ? await this.releases.verify(request.target) : null;
      if (target) requireStorageProtection(this.directory, target.release.metadata);
      if (request.mode === 'adopt') await requireCurrentBase(this.directory, target?.release.base);
      if (target && target.release.metadata.build.node !== process.version) throw new Error('This code release requires a different Node engine.');
      if (this.closing) throw new Error('The host is shutting down.');
      const checkpoint = await old.prepareRuntimeSwitch(); checkpointId = checkpoint.id;
      if (target && target.release.metadata.schema !== checkpoint.schema) throw new Error('This runtime requires a data migration. Evaluate a compatible migration before switching.');
      if (this.closing || request.taskId && await old.switchReady(request.taskId, request.id, content(request)) !== 'ready') throw new Error('The switch was stopped before activation.');
      if (request.mode === 'adopt') await requireCurrentBase(this.directory, target?.release.base);
      await old.close(); closed = true;
      const factory = target ? this.load(target.root) : this.initial;
      if (typeof factory !== 'function') throw new Error('The candidate does not implement the runtime contract.');
      replacement = await factory(this.directory, this.factoryOptions());
      // New inputs and explicit controls remain in the same database throughout.
      await this.releases.select(request.target, previous, checkpoint.id);
      await this.changed(replacement);
      this.server = replacement; this.factory = factory; this.active = request.target;
      await this.releases.settled(request.id, { status: 'adopted', checkpointId });
      replacement.resumeRuntime();
    } catch (error) {
      if (replacement) await replacement.close();
      if (closed && !this.closing) {
        const selected = await this.releases.selection();
        if (!sameRelease(selected?.current ?? null, previous)) await this.releases.select(previous, selected?.current ?? null, checkpointId!);
        this.server = await oldFactory(this.directory, this.factoryOptions());
        this.factory = oldFactory; this.active = previous;
        await this.changed(this.server); this.server.resumeRuntime();
      } else if (!this.closing) old.resumeRuntime();
      await this.releases.settled(request.id, { status: 'failed', checkpointId, error: error instanceof Error ? error.message : 'Runtime replacement failed.' });
    }
  }
  async close() {
    this.closing = true; if (this.timer) clearInterval(this.timer);
    if (this.switching) await this.server?.cancelRuntimeSwitch();
    await this.switching; await this.server?.close();
  }
}
