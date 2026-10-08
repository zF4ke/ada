import { LocalModels } from '../../apps/server/src/models/local.ts';

/** These HTTP-only fixtures explicitly prove loaded state and disabled JIT; no real runtime is contacted. */
export function loadedLocalRuntime(transport: typeof fetch, model = 'test-qwen') {
  return new LocalModels(async (url, options) => String(url).endsWith('/api/v1/models')
    ? Response.json({ models: [{ type: 'llm', key: model, loaded_instances: [{ id: model, config: { context_length: 8192 } }] }] })
    : transport(url, options), async () => true);
}
