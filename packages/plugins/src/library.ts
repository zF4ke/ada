import type { PluginInstalled, PluginLibraryState, PluginRef } from '../../protocol/src/plugins.ts';
import { samePlugin } from '../../protocol/src/plugins.ts';
import { compareVersions } from './semver.ts';

export type PluginLibraryEntry = { host: 'server' | 'desktop'; hostId: string; item: PluginInstalled };

/** One plugin stays one row while active work retains exact host and package bindings. */
export function pluginLibraryRows(entries: PluginLibraryEntry[], libraries: Partial<Record<'server' | 'desktop', PluginLibraryState>>, theme?: PluginRef) {
  const groups = new Map<string, PluginLibraryEntry[]>();
  for (const entry of entries) { const group = groups.get(entry.item.reference.id) ?? []; group.push(entry); groups.set(entry.item.reference.id, group); }
  return [...groups.values()].map(parts => {
    const rank = (entry: PluginLibraryEntry) => {
      const library = libraries[entry.host], active = library?.state.active.packages.find(value => samePlugin(value.package, entry.item.reference));
      return Number(entry.item.integrity === 'invalid') * -1000 + Number(Boolean(active?.enabled)) * 100 + Number(Boolean(entry.host === 'desktop' && theme && samePlugin(theme, entry.item.reference))) * 90 + Number(Boolean(active)) * 20 + Number(entry.host === 'server' && Boolean(entry.item.manifest.entries?.server)) * 10;
    };
    parts.sort((a, b) => rank(b) - rank(a) || compareVersions(b.item.reference.version, a.item.reference.version) || a.host.localeCompare(b.host));
    return { ...parts[0]!, parts };
  });
}
