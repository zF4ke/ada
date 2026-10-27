import { PluginCompositionHandoff, type PluginCompositionStartup } from './plugin-handoff.ts';
import { ReleaseRetention } from './release-retention.ts';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { startServer } from '../http.ts';
import { RuntimeReleases, sameRelease, type RuntimeSwitch, type ReleaseReference } from './releases.ts';
import { requireCurrentBase } from './base.ts';
import { requireStorageProtection } from '../../../../packages/security/src/capability.ts';

export type RuntimeServer = Pick<Awaited<ReturnType<typeof startServer>>,'connection'|'prepareRuntimeSwitch'|'cancelRuntimeSwitch'|'resumeRuntime'|'close'|'switchReady'|'preparePluginResume'|'verifyPluginCompositionStartup'>;
type Server = RuntimeServer;
type Factory = (directory:string,options?:Parameters<typeof startServer>[1])=>Promise<Server>;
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
  private readonly retention: ReleaseRetention;
  private readonly plugins: PluginCompositionHandoff;
  private startup?: PluginCompositionStartup;
  constructor(private readonly directory: string, private readonly initial: Factory, private readonly changed: (server: Server) => Promise<void>,
    private readonly load: (root: string) => Factory = root => createRequire(__filename)(join(root, 'runtime-entry.cjs')).startServer,
    private readonly enginePoll?: (server: Server) => Promise<boolean>, private readonly onShutdown?: () => unknown) {
    this.factory = initial; this.releases = new RuntimeReleases(directory); this.retention = new ReleaseRetention(directory); this.plugins = new PluginCompositionHandoff(directory);
  }
  private factoryOptions() {
    return { suspended: true, ...(this.startup ? {pluginHandoff:this.startup}:{}), ...(this.onShutdown ? { onShutdown: this.onShutdown } : {}) };
  }
  async start(options: { suspended?: boolean; initialOnly?: boolean; pluginHandoff?: PluginCompositionStartup } = {}) {
    this.startup=options.pluginHandoff;
    if(!this.startup)await this.plugins.recover(async(startup)=>{const selected=await this.releases.selection();if(selected?.current?.hash===startup.targetReleaseDigest)await this.releases.select(selected.previous,selected.current,selected.checkpointId,"Interrupted plugin composition restored before startup.");});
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
      await this.plugins.restoreRelease(selection.current.hash,'Selected runtime failed during startup.');
      this.startup=undefined;
      let prior = selection.previous ? await this.releases.verify(selection.previous) : null;
      if (prior) { try { requireStorageProtection(this.directory, prior.release.metadata); } catch { prior = null; } }
      this.factory = prior ? this.load(prior.root) : this.initial; this.active = prior ? selection.previous : null;
      this.server = await this.factory(this.directory, this.factoryOptions());
      await this.releases.select(this.active, selection.current, selection.checkpointId, 'Compatible version restored because the update could not start.');
    }
    await this.changed(this.server);
    if (!options.initialOnly) await this.releases.finishBoot();
    if(this.startup)await this.server.verifyPluginCompositionStartup(this.startup);
    if (!this.suspended) {await this.server.preparePluginResume?.();await this.server.resumeRuntime();}
    this.timer = setInterval(() => void this.poll(), 500); this.timer.unref();
    return this.server;
  }
  async resume() { await this.server!.preparePluginResume?.(); await this.server!.resumeRuntime(); this.suspended = false; }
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
    await this.retention.run().catch(error => console.error(error instanceof Error ? error.message : 'Code-version cleanup was skipped.'));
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
    let pluginStartup:PluginCompositionStartup|undefined;
    try {
      if (!sameRelease(request.expected, previous)) throw new Error('The runtime changed before this request reached its safe point.');
      const target = request.target ? await this.releases.verify(request.target) : null;
      if (target) requireStorageProtection(this.directory, target.release.metadata);
      pluginStartup=await this.plugins.prepare(request,target?.release.metadata);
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
      this.startup=pluginStartup;
      replacement = await factory(this.directory, this.factoryOptions());
      if(pluginStartup)await replacement.verifyPluginCompositionStartup(pluginStartup);
      // New inputs and explicit controls remain in the same database throughout.
      if(pluginStartup)await this.plugins.select(request.id);
      await this.releases.select(request.target, previous, checkpoint.id);
      await this.changed(replacement);
      this.server = replacement; this.factory = factory; this.active = request.target;
      if(pluginStartup)await this.plugins.complete(request.id);
      await replacement.preparePluginResume?.();
      await this.releases.settled(request.id, { status: 'adopted', checkpointId });
      this.startup=undefined; await replacement.resumeRuntime();
    } catch (error) {
      if (replacement) await replacement.close();
      if(pluginStartup)await this.plugins.restore(request.id,error instanceof Error?error.message:undefined);
      this.startup=undefined;
      if (closed && !this.closing) {
        const selected = await this.releases.selection();
        if (!sameRelease(selected?.current ?? null, previous)) await this.releases.select(previous, selected?.current ?? null, checkpointId!);
        this.server = await oldFactory(this.directory, this.factoryOptions());
        this.factory = oldFactory; this.active = previous;
        await this.changed(this.server); await this.server.preparePluginResume?.(); await this.server.resumeRuntime();
      } else if (!this.closing) await old.resumeRuntime();
      await this.releases.settled(request.id, { status: 'failed', checkpointId, error: error instanceof Error ? error.message : 'Runtime replacement failed.' });
    }
  }
  async close() {
    this.closing = true; if (this.timer) clearInterval(this.timer);
    if (this.switching) await this.server?.cancelRuntimeSwitch();
    await this.switching; await this.server?.close();
  }
}
