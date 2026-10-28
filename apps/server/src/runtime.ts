import type { Persistence } from './persistence.ts';
import type { Checkpoints } from './checkpoints.ts';
import { ModelService } from './models/service.ts';
import { SemanticIndex } from './knowledge/indexer.ts';
import { WorkCoordinator } from './work/coordinator.ts';
import { LocalTools } from './work/tools.ts';
import { ImageInspector } from './work/images.ts';
import { ConversationInterpreter } from './conversation/interpreter.ts';
import { ConversationFollowThrough } from './conversation/follow-through.ts';
import { connectTaskFollowThrough } from './conversation/follow-through-trigger.ts';
import { ScreenTools } from './work/screen.ts';
import { SharedScreen } from './work/shared-screen.ts';
import { MemoryReviewScheduler } from './knowledge/review-scheduler.ts';
import { ScheduleScheduler } from './scheduling/scheduler.ts';
import { storageFailureCode } from './storage-failure.ts';
import { randomUUID } from 'node:crypto';
import { createPluginServices, type PluginServicesOptions } from './plugin-services.ts';

export async function startRuntime(persistence: Persistence, dataDirectory: string, checkpoints: Checkpoints, changed: () => void, suspended = false, sharedScreen = new SharedScreen(), probe = false, pluginOptions?: Partial<PluginServicesOptions>) {
  const models = new ModelService(persistence, dataDirectory);
  let indexing: SemanticIndex | undefined, work: WorkCoordinator | undefined, interpreter: ConversationInterpreter | undefined;
  let reviews: MemoryReviewScheduler | undefined;
  let schedules: ScheduleScheduler | undefined;
  let followThrough: ConversationFollowThrough | undefined;
  let taskFailure: { component: 'tasks'; code: string } | undefined;
  let plugins: Awaited<ReturnType<typeof createPluginServices>> | undefined;
  async function close() {
    const failures: unknown[] = [];
    // Stop producers before their shared model service, even if one cleanup fails.
    for (const service of [plugins, schedules, reviews, followThrough, interpreter, work, indexing, models]) {
      try { await service?.close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'Runtime cleanup failed.');
  }
  try {
    plugins = await createPluginServices(persistence, dataDirectory, { instanceId: randomUUID(), ...pluginOptions, suspended, probe });
    await models.initialize(!probe);
    await persistence.interpretation('initializeFollowThrough');
    followThrough = new ConversationFollowThrough(persistence, models);
    followThrough.on('change', () => { changed(); void work?.refresh(); });
    followThrough.on('fault', changed);
    if (suspended || probe) await followThrough.suspend();
    indexing = new SemanticIndex(persistence, models); if (suspended) await indexing.suspend(); await indexing.initialize();
    const tools = new LocalTools(dataDirectory, undefined, undefined, new ScreenTools(undefined, undefined, sharedScreen), checkpoints).attachPlugins(plugins.plugins).attachPluginLibrary(plugins.libraryTools);
    work = new WorkCoordinator(persistence, models, tools, undefined, undefined, indexing, new ImageInspector(persistence, dataDirectory, models));
    work.on('fault', error => { taskFailure ??= { component: 'tasks', code: storageFailureCode(error) ?? 'task_scheduler_failed' }; changed(); });
    work.on('change', changed); connectTaskFollowThrough(work, followThrough); if (suspended) await work.suspend(); await work.initialize();
    models.on('configuration', () => {
      void work!.followSelectedReviewModel().catch(() => { /* The coordinator records and emits its storage fault. */ });
      // A server-side switch, such as following the Codex plan's models, must also release waiting messages.
      interpreter?.kick();
    });
    interpreter = new ConversationInterpreter(persistence, models, work, indexing, sharedScreen);
    interpreter.on('change', () => { changed(); followThrough!.kick(); }); if (suspended) await interpreter.suspend(); interpreter.kick();
    followThrough.kick();
    reviews = new MemoryReviewScheduler(persistence, () => !probe && models.state().configured ? models.state().configuration.selected : undefined, () => work!.refresh(), changed);
    if (!suspended) reviews.start();
    schedules = new ScheduleScheduler(() => probe ? Promise.resolve([]) : persistence.schedules('fire'), async () => { await work!.refresh(); changed(); });
    if (!suspended) schedules.start();
    return { models, indexing, work, interpreter, followThrough, reviews, schedules, plugins, close,
      health() { return { failed: Boolean(taskFailure), componentFailures: taskFailure ? [taskFailure] : [] }; },
      async suspend() { await Promise.all([reviews!.suspend(), schedules!.suspend()]); await plugins!.suspend(); await Promise.all([followThrough!.suspend(), interpreter!.suspend(), work!.suspend(), indexing!.suspend()]); },
      resume() { indexing!.resumeScheduling(); work!.resumeScheduling(); interpreter!.resumeScheduling(); if (!probe) followThrough!.resumeScheduling(); reviews!.resume(); schedules!.resume(); },
    };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Runtime startup failed.'); }
    throw error;
  }
}
