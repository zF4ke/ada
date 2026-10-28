import { readFile, stat, writeFile, unlink, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';

const limit = 8 * 1024 * 1024;
export class CodexCatalogError extends Error {
  readonly reason: 'missing' | 'incompatible';
  constructor(reason: 'missing' | 'incompatible') { super('Codex model metadata is missing or incompatible. Open Codex to refresh its model catalog, then retry in Ada.'); this.reason = reason; }
}
const metadataError = () => new CodexCatalogError('incompatible');
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Preserve model metadata while giving Ada sole ownership of executable tools. */
export function adaCodexCatalog(value: unknown, requestedModel?: string) {
  if (!object(value) || !Array.isArray(value.models) || !value.models.length || value.models.length > 2000) throw metadataError();
  const slugs = new Set<string>();
  const models = value.models.map((model: unknown) => {
    if (!object(model) || typeof model.slug !== 'string' || !model.slug || model.slug.length > 200 || /[\u0000-\u001f]/.test(model.slug) || slugs.has(model.slug)
      || !Array.isArray(model.supported_reasoning_levels) || !model.supported_reasoning_levels.length
      || model.supported_reasoning_levels.some(level => !object(level) || typeof level.effort !== 'string' || !level.effort)
      || typeof model.default_reasoning_level !== 'string' || !model.default_reasoning_level
      || !Number.isSafeInteger(model.context_window) || Number(model.context_window) <= 0
      || !Array.isArray(model.input_modalities) || !model.input_modalities.length || model.input_modalities.some(mode => typeof mode !== 'string' || !mode)
      || model.tool_mode != null && (typeof model.tool_mode !== 'string' || !model.tool_mode)
      || model.experimental_supported_tools !== undefined && (!Array.isArray(model.experimental_supported_tools) || model.experimental_supported_tools.some(tool => typeof tool !== 'string'))
      || model.node_repl_disabled !== undefined && typeof model.node_repl_disabled !== 'boolean'
      || model.supports_search_tool !== undefined && typeof model.supports_search_tool !== 'boolean') throw metadataError();
    slugs.add(model.slug);
    // Codex registers apply_patch from model metadata independently of feature disables.
    // Upstream mode names can change. Ada replaces them before Codex reads this catalog.
    return { ...structuredClone(model), slug: model.slug, tool_mode: 'direct', apply_patch_tool_type: null, experimental_supported_tools: [], node_repl_disabled: true, supports_search_tool: false };
  });
  if (requestedModel !== undefined && !slugs.has(requestedModel)) throw metadataError();
  return { models };
}

/** The Codex setting applies only at process startup, never through thread overrides. */
export async function prepareCodexCatalog(directory: string, requestedModel?: string, options: { codexHome?: string } = {}) {
  const home = options.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex');
  let catalog: ReturnType<typeof adaCodexCatalog>;
  try {
    const source = join(home, 'models_cache.json');
    const info = await stat(source);
    if (!info.isFile() || info.size > limit) throw metadataError();
    const bytes = await readFile(source);
    if (bytes.length > limit) throw metadataError();
    catalog = adaCodexCatalog(JSON.parse(bytes.toString('utf8')), requestedModel);
  } catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') throw new CodexCatalogError('missing'); throw metadataError(); }
  await mkdir(directory, { recursive: true });
  const path = join(directory, `model-tools-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(catalog), { flag: 'wx', mode: 0o600 });
  const digest = (entry: unknown) => createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  return { path, identity(model: string) { const entry = catalog.models.find(entry => entry.slug === model); if (!entry) throw metadataError(); return digest(entry); },
    async current(model: string) {
      const source = join(home, 'models_cache.json'), info = await stat(source);
      if (!info.isFile() || info.size > limit) throw metadataError();
      const bytes = await readFile(source); if (bytes.length > limit) throw metadataError();
      return digest(adaCodexCatalog(JSON.parse(bytes.toString('utf8')), model).models.find(entry => entry.slug === model));
    },
    async cleanup() { await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; }); } };
}
