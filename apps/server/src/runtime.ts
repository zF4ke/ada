import type { Persistence } from './persistence.ts';
import type { Checkpoints } from './checkpoints.ts';
import { ModelService } from './models/service.ts';
import { SemanticIndex } from './knowledge/indexer.ts';
import { WorkCoordinator } from './work/coordinator.ts';
import { LocalTools } from './work/tools.ts';
import { ImageInspector } from './work/images.ts';
import { ConversationInterpreter } from './conversation/interpreter.ts';
import { ScreenTools } from './work/screen.ts';
import { SharedScreen } from './work/shared-screen.ts';

export async function startRuntime(persistence: Persistence, dataDirectory: string, checkpoints: Checkpoints, changed: () => void, suspended = false, sharedScreen = new SharedScreen(), probe = false) {
  const models = new ModelService(persistence, dataDirectory);
  let indexing: SemanticIndex | undefined, work: WorkCoordinator | undefined, interpreter: ConversationInterpreter | undefined;
  async function close() {
    const failures: unknown[] = [];
    // Stop producers before their shared model service, even if one cleanup fails.
    for (const service of [interpreter, work, indexing, models]) {
      try { await service?.close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'Runtime cleanup failed.');
  }
  try {
    await models.initialize(!probe);
    indexing = new SemanticIndex(persistence, models); if (suspended) await indexing.suspend(); await indexing.initialize();
    work = new WorkCoordinator(persistence, models, new LocalTools(dataDirectory, undefined, undefined, new ScreenTools(undefined, undefined, sharedScreen), checkpoints), undefined, undefined, indexing, new ImageInspector(persistence, dataDirectory, models));
    work.on('change', changed); if (suspended) await work.suspend(); await work.initialize();
    interpreter = new ConversationInterpreter(persistence, models, work, indexing, sharedScreen);
    interpreter.on('change', changed); if (suspended) await interpreter.suspend(); interpreter.kick();
    return { models, indexing, work, interpreter, close,
      async suspend() { await Promise.all([interpreter!.suspend(), work!.suspend(), indexing!.suspend()]); },
      resume() { indexing!.resumeScheduling(); work!.resumeScheduling(); interpreter!.resumeScheduling(); },
    };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Runtime startup failed.'); }
    throw error;
  }
}
