import type { PluginInstalled, PluginSelection } from '../../protocol/src/plugins.ts';

/** A dependency and all enabled dependents must leave one selection together. */
export function planPluginDisable(selection: PluginSelection[], installed: PluginInstalled[], packageId: string) {
  const disabled = new Set([packageId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const selected of selection) {
      if (!selected.enabled || disabled.has(selected.package.id)) continue;
      const item = installed.find(item => item.reference.id === selected.package.id && item.reference.version === selected.package.version && item.reference.digest === selected.package.digest);
      if (!item) throw new Error('Refresh the installed package metadata before changing dependencies.');
      if (Object.keys(item.manifest.dependencies).some(id => disabled.has(id))) { disabled.add(selected.package.id); changed = true; }
    }
  }
  return { packages: selection.map(item => disabled.has(item.package.id) ? { ...item, enabled: false } : item), dependents: [...disabled].filter(id => id !== packageId).sort() };
}
