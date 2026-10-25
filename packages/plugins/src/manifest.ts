import Ajv, { type ValidateFunction } from 'ajv';
import type { PluginManifest } from '../../protocol/src/plugins.ts';
import { canonical, digest, keys, localId, packagePath, plainObject, pluginId, validDigest } from './identity.ts';
import { validRange, validVersion } from './semver.ts';
import { validateStateDeclarations } from './state-contract.ts';

export const pluginLimits = { manifestBytes: 1_000_000, files: 4096, fileBytes: 32_000_000, packageBytes: 128_000_000, archiveBytes: 180_000_000, catalogBytes: 2_000_000, messageBytes: 4_000_000 } as const;
const text = (v: unknown, maximum = 16000): v is string => typeof v === 'string' && v.length > 0 && v.length <= maximum;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 4096 && v.every(item => text(item, 512)) && new Set(v).size === v.length;
const schemaCache = new Map<string, ValidateFunction>();
function compileSchema(value: Record<string, unknown>) {
  const key = digest(canonical(value)), cached = schemaCache.get(key); if (cached) return cached;
  // Schemas are independent documents. Reused $id values across packages must not collide or retain every parsed poll object.
  const validator = new Ajv({ strict: false, allErrors: false }).compile(value); schemaCache.set(key, validator);
  if (schemaCache.size > 256) schemaCache.delete(schemaCache.keys().next().value!); return validator;
}
const schema = (v: unknown) => { if (!plainObject(v)) throw new Error('Plugin schema must be an object.'); compileSchema(v); };
const list = (v: unknown): Record<string, unknown>[] => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > 4096 || v.some(item => !plainObject(item))) throw new Error('Invalid plugin contribution list.'); return v; };
const grantList = (v: unknown) => { if (!strings(v) || v.some(item => !/^[a-z][a-z0-9.*-]{0,127}$/.test(item))) throw new Error('Invalid plugin grants.'); };

export function validateManifest(raw: unknown): PluginManifest {
  if (!plainObject(raw)) throw new Error('Plugin manifest must be an object.');
  if (Buffer.byteLength(canonical(raw)) > pluginLimits.manifestBytes) throw new Error('Plugin manifest exceeds its byte limit.');
  keys(raw, ['format', 'id', 'name', 'description', 'version', 'license', 'author', 'enabledByDefault', 'engines', 'hosts', 'entries', 'state', 'dependencies', 'conflicts', 'after', 'grants', 'network', 'externalLinks', 'importNamespaces', 'credentials', 'files', 'contributes']);
  validateStateDeclarations(raw.state);
  if (raw.enabledByDefault !== undefined && typeof raw.enabledByDefault !== 'boolean') throw new Error('Invalid plugin default enablement.');
  if (raw.author !== undefined && (!text(raw.author, 200) || !raw.author.trim() || /[\u0000-\u001f\u007f]/.test(raw.author))) throw new Error('Plugin author must be a readable name of at most 200 characters.');
  if (raw.format !== 1 || !pluginId(raw.id) || !text(raw.name, 200) || !text(raw.description) || !validVersion(raw.version) || !text(raw.license, 256) || !plainObject(raw.engines)) throw new Error('Invalid plugin identity or engine declaration.');
  keys(raw.engines, ['ada', 'pluginApi']);
  if (!validRange(raw.engines.ada) || !validRange(raw.engines.pluginApi) || !strings(raw.hosts) || !raw.hosts.length || raw.hosts.some(host => !['server', 'desktop'].includes(host))) throw new Error('Invalid plugin compatibility or hosts.');
  if (!plainObject(raw.dependencies) || Object.entries(raw.dependencies).some(([id, range]) => !pluginId(id) || !validRange(range)) || !strings(raw.conflicts) || !strings(raw.after) || [...raw.conflicts, ...raw.after].some(id => !pluginId(id))) throw new Error('Invalid plugin dependency graph.');
  grantList(raw.grants);
  if (raw.importNamespaces !== undefined && (!strings(raw.importNamespaces) || raw.importNamespaces.some(prefix => !/^[a-z][a-z0-9./_-]{0,127}\/$/.test(prefix) || prefix.includes('..')))) throw new Error('Invalid external import namespace prefix.');
  if (raw.externalLinks !== undefined) { if (!strings(raw.externalLinks)) throw new Error('Invalid external link origins.'); for (const origin of raw.externalLinks) { const url = new URL(origin); if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) throw new Error('External links require exact HTTPS origins.'); } }
  const credentialSlots = new Set<string>();
  for (const credential of list(raw.credentials)) {
    keys(credential, ['slot', 'legacyFile', 'disabledFile', 'secretFields']);
    if (!localId(credential.slot) || credentialSlots.has(credential.slot)) throw new Error('Invalid or duplicate credential slot.'); credentialSlots.add(credential.slot);
    for (const key of ['legacyFile', 'disabledFile']) if (credential[key] !== undefined && (typeof credential[key] !== 'string' || packagePath(credential[key]).includes('/'))) throw new Error('Legacy credential files must be basenames.');
    if (credential.secretFields !== undefined && (!strings(credential.secretFields) || credential.secretFields.some(field => !/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)*$/.test(field)))) throw new Error('Invalid credential secret field path.');
  }
  if (raw.network !== undefined) {
    if (!plainObject(raw.network)) throw new Error('Invalid network declaration.'); keys(raw.network, ['origins', 'credentialEndpoints']);
    if (!strings(raw.network.origins)) throw new Error('Invalid plugin origins.');
    for (const origin of raw.network.origins) { const url = new URL(origin); if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) throw new Error('Plugin origins must be exact HTTPS origins.'); }
    if (raw.network.credentialEndpoints !== undefined) {
      if (!strings(raw.network.credentialEndpoints)) throw new Error('Invalid credential endpoints.');
      for (const endpoint of raw.network.credentialEndpoints) { const url = new URL(endpoint); if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !raw.network.origins.includes(url.origin)) throw new Error('Credential endpoints require exact URLs at declared origins.'); }
    }
  }
  const files = list(raw.files), paths = new Set<string>(); let total = 0;
  if (!Array.isArray(raw.files) || files.length > pluginLimits.files) throw new Error('Invalid plugin file inventory.');
  for (const file of files) {
    keys(file, ['path', 'sha256', 'bytes']); const path = packagePath(file.path), normalized = path.toLowerCase();
    if (path === 'ada-plugin.json' || paths.has(normalized) || !validDigest(file.sha256) || !Number.isSafeInteger(file.bytes) || Number(file.bytes) < 0 || Number(file.bytes) > pluginLimits.fileBytes) throw new Error('Invalid or duplicate plugin file.');
    total += Number(file.bytes); paths.add(normalized);
  }
  if (total > pluginLimits.packageBytes) throw new Error('Plugin package exceeds its byte limit.');
  const filePath = (v: unknown) => { const path = packagePath(v); if (!files.some(file => file.path === path)) throw new Error('Contribution path is not inventoried.'); return path; };
  if (raw.entries !== undefined) {
    if (!plainObject(raw.entries)) throw new Error('Invalid plugin entries.'); keys(raw.entries, ['server', 'desktop', 'desktopStyles']);
    for (const host of ['server', 'desktop']) if (raw.entries[host] !== undefined && (!raw.hosts.includes(host) || !/\.(?:mjs|cjs|js)$/.test(filePath(raw.entries[host])))) throw new Error('Invalid plugin executable entry.');
    if (raw.entries.desktopStyles !== undefined) { if (!raw.entries.desktop || !strings(raw.entries.desktopStyles)) throw new Error('Desktop styles require a compiled desktop entry.'); for (const path of raw.entries.desktopStyles) if (!filePath(path).endsWith('.css')) throw new Error('Desktop style entries must be inventoried CSS files.'); }
  }
  if (!plainObject(raw.contributes)) throw new Error('Missing plugin contributions.');
  keys(raw.contributes, ['tools', 'actions', 'settings', 'themes', 'views', 'guidance', 'skills', 'hooks', 'patches', 'legacyRoutes']);
  const unique = (items: Record<string, unknown>[]) => { const ids = new Set(); for (const item of items) { if (!localId(item.id) || ids.has(item.id)) throw new Error('Duplicate or invalid contribution ID.'); ids.add(item.id); } return items; };
  const checkGrants = (v: unknown) => { grantList(v); if ((v as string[]).some(grant => !(raw.grants as string[]).includes(grant))) throw new Error('Contribution requests an undeclared grant.'); };
  const handler = (v: unknown) => { if (!localId(v)) throw new Error('Invalid plugin handler identity.'); };
  const tools = unique(list(raw.contributes.tools));
  for (const tool of tools) {
    keys(tool, ['id', 'aliases', 'description', 'input', 'output', 'family', 'guidance', 'grants', 'resources', 'prepare', 'handler', 'recovery', 'standalone', 'effect', 'retry', 'progressLabel']);
    if (!text(tool.description) || !text(tool.progressLabel, 200) || !plainObject(tool.family) || !localId(tool.family.id) || !text(tool.family.description) || typeof tool.standalone !== 'boolean' || !['read', 'write', 'import'].includes(String(tool.effect)) || !['safe', 'inspect-before-retry'].includes(String(tool.retry))) throw new Error('Invalid plugin tool.');
    keys(tool.family, ['id', 'description']); schema(tool.input); if (tool.output) schema(tool.output); checkGrants(tool.grants); handler(tool.handler);
    for (const key of ['prepare', 'recovery']) if (tool[key] !== undefined) handler(tool[key]);
    if (tool.aliases !== undefined && (!strings(tool.aliases) || tool.aliases.some(alias => !localId(alias)))) throw new Error('Invalid plugin tool aliases.');
    if (tool.guidance !== undefined && !strings(tool.guidance)) throw new Error('Invalid plugin guidance references.');
    for (const resource of list(tool.resources)) { keys(resource, ['key', 'mode']); if (!text(resource.key, 512) || !['read', 'write'].includes(String(resource.mode))) throw new Error('Invalid plugin resource.'); }
    if (!Array.isArray(tool.resources)) throw new Error('Plugin tools require resource declarations.');
  }
  const actions = unique(list(raw.contributes.actions));
  for (const action of actions) {
    keys(action, ['id', 'input', 'output', 'handler', 'grants', 'effect', 'cleanup', 'purpose']); schema(action.input); if (action.output) schema(action.output); handler(action.handler); checkGrants(action.grants);
    if (!['read', 'write', 'credential'].includes(String(action.effect)) || action.cleanup !== undefined && typeof action.cleanup !== 'boolean') throw new Error('Invalid plugin action.');
    if (action.cleanup && (action.effect !== 'credential' || action.purpose !== 'disconnect')) throw new Error('Cleanup actions must explicitly disconnect credentials.');
    if (action.purpose !== undefined && !['state', 'configure', 'connect', 'disconnect', 'external'].includes(String(action.purpose))) throw new Error('Invalid plugin action purpose.');
  }
  for (const settings of unique(list(raw.contributes.settings))) {
    keys(settings, ['id', 'title', 'description', 'icon', 'fields', 'stateAction', 'actions']);
    if (!text(settings.title, 200) || !actions.some(action => action.id === settings.stateAction && action.effect === 'read')) throw new Error('Settings require a read-only state action.');
    if (settings.icon !== undefined) filePath(settings.icon);
    const fields = unique(list(settings.fields));
    for (const field of fields) {
      keys(field, ['id', 'label', 'type', 'description', 'options']);
      if (!text(field.label, 200) || !['text', 'secret', 'boolean', 'number', 'select'].includes(String(field.type))) throw new Error('Invalid plugin settings field.');
      if (field.options !== undefined) for (const option of list(field.options)) { keys(option, ['value', 'label']); if (!text(option.value) || !text(option.label)) throw new Error('Invalid setting option.'); }
    }
    for (const action of list(settings.actions)) { keys(action, ['id', 'label', 'description', 'fields', 'confirm']); if (!actions.some(item => item.id === action.id) || !text(action.label) || action.fields !== undefined && (!strings(action.fields) || action.fields.some(id => !fields.some(field => field.id === id)))) throw new Error('Invalid settings action.'); }
  }
  for (const route of list(raw.contributes.legacyRoutes)) {
    keys(route, ['path', 'stateAction', 'actionField', 'actions']);
    if (typeof route.path !== 'string' || !/^\/v1\/[a-z0-9/-]{1,120}$/.test(route.path) || !actions.some(action => action.id === route.stateAction && action.effect === 'read') || !localId(route.actionField) || !plainObject(route.actions) || Object.entries(route.actions).some(([name, id]) => !localId(name) || !actions.some(action => action.id === id))) throw new Error('Invalid plugin compatibility route.');
  }
  for (const theme of unique(list(raw.contributes.themes))) {
    keys(theme, ['id', 'name', 'appearance', 'tokens', 'assets']);
    if (!text(theme.name, 200) || !['dark', 'light'].includes(String(theme.appearance)) || !plainObject(theme.tokens)) throw new Error('Invalid plugin theme.');
    for (const [key, value] of Object.entries(theme.tokens)) if (!/^--[a-z][a-z0-9-]{0,80}$/.test(key) || !text(value, 512) || /[;{}<>]|url\s*\(|expression\s*\(|@import|!important/i.test(value)) throw new Error('Theme values must be safe CSS token values.');
    if (theme.assets !== undefined) { if (!strings(theme.assets)) throw new Error('Invalid theme assets.'); theme.assets.forEach(filePath); }
  }
  for (const view of unique(list(raw.contributes.views))) {
    keys(view, ['id', 'title', 'path', 'actions', 'kind', 'slot', 'brand']); filePath(view.path);
    if (!text(view.title) || !['sandbox', 'compiled'].includes(String(view.kind)) || !strings(view.actions) || view.actions.some(id => !actions.some(action => action.id === id)) || view.slot !== undefined && !['settings', 'navigation'].includes(String(view.slot))) throw new Error('Invalid plugin view.');
    if (view.kind === 'compiled' && (!plainObject(raw.entries) || view.path !== raw.entries.desktop)) throw new Error('Compiled API v1 views must use the declared desktop entry.');
    if (view.kind === 'sandbox' && (typeof view.path !== 'string' || !/\.html?$/i.test(view.path))) throw new Error('Sandbox views require an inventoried HTML file.');
    if (view.brand !== undefined) { if (!plainObject(view.brand)) throw new Error('Invalid plugin brand.'); keys(view.brand, ['label', 'icon', 'color']); if (!text(view.brand.label, 200)) throw new Error('Invalid brand label.'); filePath(view.brand.icon); if (view.brand.color !== undefined && (typeof view.brand.color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(view.brand.color))) throw new Error('Invalid brand color.'); }
  }
  for (const guide of unique(list(raw.contributes.guidance))) { keys(guide, ['id', 'description', 'path', 'tools']); filePath(guide.path); if (!text(guide.description) || !strings(guide.tools) || guide.tools.some(id => !tools.some(tool => tool.id === id))) throw new Error('Invalid plugin guidance.'); }
  for (const skill of unique(list(raw.contributes.skills))) { keys(skill, ['id', 'description', 'path']); filePath(skill.path); if (!text(skill.description)) throw new Error('Invalid plugin skill.'); }
  const hooks = unique(list(raw.contributes.hooks)); if (hooks.length > 32) throw new Error('A package may declare at most 32 lifecycle hooks.');
  for (const hook of hooks) { keys(hook, ['id', 'event', 'handler']); handler(hook.handler); if (!['activate', 'deactivate', 'task-start', 'task-stop'].includes(String(hook.event))) throw new Error('Invalid lifecycle hook.'); }
  for (const patch of unique(list(raw.contributes.patches))) {
    keys(patch, ['id', 'path', 'kind', 'inputs', 'outputs', 'after', 'integrates']); filePath(patch.path);
    if (patch.kind !== undefined && !['diff', 'overlay'].includes(String(patch.kind))) throw new Error('Invalid source patch kind.');
    if (!Array.isArray(patch.inputs) || !patch.inputs.length) throw new Error('Source patches require expected inputs.');
    for (const item of [...list(patch.inputs), ...list(patch.outputs)]) { keys(item, ['path', 'sha256']); packagePath(item.path); if (item.sha256 !== null && !validDigest(item.sha256)) throw new Error('Invalid patch file identity.'); }
    if (patch.after !== undefined && !strings(patch.after)) throw new Error('Invalid patch ordering.');
    if (patch.integrates !== undefined && (!strings(patch.integrates) || patch.integrates.some(key => !/^[a-z][a-z0-9.-]+:[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key)))) throw new Error('Invalid explicit patch integration identities.');
    if (patch.kind === 'overlay' && ((patch.inputs as unknown[]).length !== 1 || !Array.isArray(patch.outputs) || patch.outputs.length !== 1 || !plainObject(patch.outputs[0]) || patch.outputs[0].path !== (patch.inputs[0] as Record<string, unknown>).path)) throw new Error('An overlay requires one matching input and output path.');
  }
  const guides = list(raw.contributes.guidance);
  for (const tool of tools) if (tool.guidance !== undefined && (tool.guidance as string[]).some(id => !guides.some(guide => guide.id === id))) throw new Error('Tool references unknown guidance.');
  if ((tools.length || actions.length || list(raw.contributes.hooks).length) && (!plainObject(raw.entries) || !raw.entries.server)) throw new Error('Executable contributions require a server entry.');
  return structuredClone(raw) as PluginManifest;
}

export function validateSchemaInput(schema: Record<string, unknown>, value: unknown) { if (!compileSchema(schema)(value)) throw new Error('Plugin input or output does not match its schema.'); }
