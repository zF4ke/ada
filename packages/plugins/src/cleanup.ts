import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginRef, PluginSelection } from '../../protocol/src/plugins.ts';
import { optionalJson } from './files.ts';
import { validDigest, pluginId } from './identity.ts';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Protection = { blocked: boolean; packages: PluginRef[] };

/** Replacement is complete only after its startup transaction can no longer roll back. */
export async function pluginCleanupProtection(data: string, namespace: 'plugins' | 'desktop-plugins'): Promise<Protection> {
  const packages: PluginRef[] = [];
  const names = (path: string) => readdir(path).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  try {
    const installs = join(data, 'setup-recovery');
    for (const id of (await names(installs)).filter(name => uuid.test(name))) {
      const journal = await optionalJson<{ phase: string }>(join(installs, id, 'journal.json'));
      if (journal && !['confirmed', 'restored'].includes(journal.phase)) return { blocked: true, packages };
    }
    const handoffs = join(data, 'plugin-compositions/handoffs');
    for (const name of (await names(handoffs)).filter(name => uuid.test(name.replace(/\.json$/, '')) && name.endsWith('.json'))) {
      const journal = await optionalJson<{ phase: string; previous: { packages: PluginSelection[] }; previousDesktop?: { packages: PluginSelection[] }; startup: { desired: PluginSelection[] } }>(join(handoffs, name));
      if (!journal || ['committed', 'restored'].includes(journal.phase)) continue;
      if (!['prepared', 'selected', 'restoring'].includes(journal.phase)) return { blocked: true, packages };
      const retained = namespace === 'plugins' ? [...journal.previous.packages, ...journal.startup.desired] : journal.previousDesktop?.packages ?? [];
      for (const item of retained) {
        if (!pluginId(item.package.id) || !validDigest(item.package.digest) || typeof item.package.version !== 'string') return { blocked: true, packages };
        packages.push(item.package);
      }
    }
    return { blocked: false, packages };
  } catch { return { blocked: true, packages }; }
}
