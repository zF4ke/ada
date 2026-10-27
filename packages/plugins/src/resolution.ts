import type { BuildComposition, PluginInstalled, PluginRef, PluginResolution, PluginSelection } from '../../protocol/src/plugins.ts';
import { canonical, digest, samePlugin } from './identity.ts';
import { satisfies } from './semver.ts';

export function resolvePlugins(selection: PluginSelection[], installed: Pick<PluginInstalled, 'reference' | 'manifest' | 'integrity'>[], adaVersion: string, availableCompiledRefs: PluginRef[] = [], reservedToolNames: readonly string[] = []): PluginResolution {
  const all = new Set<string>(), selected = new Map<string, Pick<PluginInstalled, 'reference' | 'manifest' | 'integrity'>>();
  for (const item of selection) {
    if (all.has(item.package.id)) throw new Error('Only one version of a plugin ID may be selected.'); all.add(item.package.id);
    const record = installed.find(candidate => samePlugin(candidate.reference, item.package)); if (!record) throw new Error(`Plugin ${item.package.id} is not installed at the selected digest.`);
    if (!Array.isArray(item.grants) || new Set(item.grants).size !== item.grants.length || item.grants.some(grant => !record.manifest.grants.includes(grant)) || !Number.isSafeInteger(item.grantRevision) || item.grantRevision < 0) throw new Error(`Invalid grants for ${item.package.id}.`);
    if (!item.enabled) continue;
    if (record.integrity === 'invalid') throw new Error(`Plugin ${item.package.id} failed integrity checks. Disable or reinstall it.`);
    if (!satisfies(adaVersion, record.manifest.engines.ada) || !satisfies('1.0.0', record.manifest.engines.pluginApi)) throw new Error(`Plugin ${item.package.id} is incompatible with this Ada release.`);
    selected.set(item.package.id, record);
  }
  const edges = new Map<string, Set<string>>([...selected.keys()].map(id => [id, new Set()]));
  const names = new Set<string>(), routes = new Set<string>();
  for (const [id, record] of selected) {
    for (const conflict of record.manifest.conflicts) if (selected.has(conflict)) throw new Error(`Plugin ${id} conflicts with ${conflict}.`);
    for (const [dependency, range] of Object.entries(record.manifest.dependencies)) {
      const other = selected.get(dependency); if (!other || !satisfies(other.reference.version, range)) throw new Error(`Plugin ${id} requires enabled ${dependency} ${range}.`);
      edges.get(id)!.add(dependency);
    }
    for (const predecessor of record.manifest.after) if (selected.has(predecessor)) edges.get(id)!.add(predecessor);
    for (const tool of record.manifest.contributes.tools ?? []) for (const name of [toolName(id, tool.id), ...tool.aliases ?? []]) {
      if (names.has(name) || reservedToolNames.includes(name)) throw new Error(`Duplicate or reserved plugin tool name ${name}.`); names.add(name);
    }
    for (const route of record.manifest.contributes.legacyRoutes ?? []) { if (routes.has(route.path)) throw new Error(`Multiple plugins claim compatibility route ${route.path}.`); routes.add(route.path); }
  }
  const order: string[] = [], remaining = new Set([...selected.keys()].sort());
  while (remaining.size) {
    const next = [...remaining].find(id => [...edges.get(id)!].every(dependency => !remaining.has(dependency)));
    if (!next) throw new Error('Plugin dependency or ordering graph contains a cycle.'); remaining.delete(next); order.push(next);
  }
  const exclusive = new Map<string, string>();
  for (const id of order) for (const patch of selected.get(id)!.manifest.contributes.patches ?? []) for (const output of patch.outputs ?? []) {
    const target = output.path.toLowerCase(), predecessor = exclusive.get(target);
    if (predecessor && predecessor !== id && !edges.get(id)!.has(predecessor)) throw new Error(`Unordered source replacements overlap at ${output.path}. Declare the touching predecessor explicitly.`);
    exclusive.set(target, id);
  }
  return { packages: order.map(id => ({ reference: selected.get(id)!.reference, manifest: selected.get(id)!.manifest })), order,
    requiresBuild: [...selected.values()].some(item => Boolean(item.manifest.contributes.patches?.length) || Boolean(item.manifest.entries?.desktop || item.manifest.contributes.views?.some(view => view.kind === 'compiled')) && !availableCompiledRefs.some(reference => samePlugin(reference, item.reference))) };
}
export function toolName(packageId: string, id: string) { return 'plugin_' + digest(packageId + '/' + id).slice(0, 16) + '_' + id.slice(0, 32); }
export function sealBuildComposition(value: Omit<BuildComposition, 'digest'>): BuildComposition { return { ...value, digest: digest(canonical(value)) }; }
export function verifyBuildComposition(value: BuildComposition) { const { digest: expected, ...body } = value; if (digest(canonical(body)) !== expected) throw new Error('Build composition identity does not match its inputs.'); return value; }
