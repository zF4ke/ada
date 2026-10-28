import type { DesktopBridge } from '../../../../packages/protocol/src/index.ts';
import type { ModelConfiguration, ModelRoute, ModelState } from '../../../../packages/protocol/src/models.ts';

export type ModelConfigurationMutation = (current: ModelConfiguration, state: ModelState) => ModelConfiguration | Promise<ModelConfiguration>;

export function createModelConfigurationMutator(client: Pick<DesktopBridge, 'models' | 'configureModels'>) {
  let pending: Promise<unknown> = Promise.resolve();
  return (change: ModelConfigurationMutation): Promise<ModelState> => {
    const operation = pending.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const current = await client.models();
        const configuration = await change(structuredClone(current.configuration), current);
        const result = await client.configureModels(configuration, current.configurationRevision);
        if (!('configurationConflict' in result)) return result;
        if (attempt >= 2) throw Object.assign(new Error('Model settings keep changing. Try again.'), { code: 'configuration_changed' });
      }
    });
    pending = operation.catch(() => {});
    return operation;
  };
}

export function updateModelRoute(configuration: ModelConfiguration, model: string, change: (route: ModelRoute) => ModelRoute): ModelConfiguration {
  if (!configuration.routes.some(route => route.model === model)) throw new Error('This model is no longer enabled. Select it again before changing its settings.');
  return { ...configuration, routes: configuration.routes.map(route => route.model === model ? change(route) : route) };
}

export function modelConfigurationError(error: unknown, fallback: string): string {
  return error instanceof Error && (error.message.startsWith('This model is no longer enabled.') || 'code' in error && error.code === 'configuration_changed') ? error.message : fallback;
}

let shared: ReturnType<typeof createModelConfigurationMutator> | undefined;
export function mutateModelConfiguration(change: ModelConfigurationMutation): Promise<ModelState> {
  shared ??= createModelConfigurationMutator(window.ada);
  return shared(change);
}
