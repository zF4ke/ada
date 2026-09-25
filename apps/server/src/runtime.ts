import type { Persistence } from './persistence.ts';
import type { Checkpoints } from './checkpoints.ts';
import { ModelService } from './models/service.ts';
import { SemanticIndex } from './knowledge/indexer.ts';
import { WorkCoordinator } from './work/coordinator.ts';
import { LocalTools } from './work/tools.ts';
import { ImageInspector } from './work/images.ts';
import { ConversationInterpreter } from './conversation/interpreter.ts';

export async function startRuntime(persistence: Persistence, dataDirectory: string, checkpoints: Checkpoints, changed: () => void) {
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
    await models.initialize();
    indexing = new SemanticIndex(persistence, models); await indexing.initialize();
    work = new WorkCoordinator(persistence, models, new LocalTools(dataDirectory, undefined, undefined, undefined, checkpoints), undefined, undefined, indexing, new ImageInspector(persistence, dataDirectory, models));
    work.on('change', changed); await work.initialize();
    interpreter = new ConversationInterpreter(persistence, models, work, indexing);
    interpreter.on('change', changed); interpreter.kick();
    return { models, indexing, work, interpreter, close };
  } catch (error) {
    try { await close(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'Runtime startup failed.'); }
    throw error;
  }
}
