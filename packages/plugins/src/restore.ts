import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginRef } from '../../protocol/src/plugins.ts';
import { PluginPackages } from './acquisition.ts';
import { optionalJson } from './files.ts';
import { canonical, digest, packagePath, samePlugin, validDigest } from './identity.ts';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Restore exact known code from retained application artifacts, without retaining installed version history. */
export async function restorePluginInputs(data: string, namespace: 'plugins' | 'desktop-plugins', references: PluginRef[]) {
  const store = new PluginPackages(data, { namespace }), missing: PluginRef[] = [];
  for (const reference of references) {
    try { await store.inspect(reference); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; missing.push(reference); }
  }
  if (!missing.length) return;
  const roots = [join(data, 'app/resources/server')];
  for (const kind of ['engine-releases', 'runtime-releases']) {
    const names = await readdir(join(data, kind)).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const id of names.filter(name => uuid.test(name)).slice(0, 512)) {
      const root = join(data, kind, id), stat = await lstat(root);
      if (stat.isDirectory() && !stat.isSymbolicLink()) roots.push(kind === 'engine-releases' ? join(root, 'package/resources/server') : root);
    }
  }
  for (const root of roots) {
    const inventory = await optionalJson<{ format: number; releaseDigest: string; packages: { path: string; digest: string }[] }>(join(root, 'builtin-inventory.json'));
    if (!inventory || inventory.format !== 1 || !validDigest(inventory.releaseDigest) || !Array.isArray(inventory.packages) || inventory.packages.length > 256) continue;
    for (const reference of [...missing]) {
      const entry = inventory.packages.find(item => item.digest === reference.digest); if (!entry) continue;
      const contents = await store.inspectFolder(join(root, packagePath(entry.path)));
      const actual = { id: contents.manifest.id, version: contents.manifest.version, digest: digest(canonical(contents.manifest)) };
      if (!samePlugin(actual, reference)) throw new Error('The retained plugin artifact differs from the exact restore input.');
      await store.publish(contents.manifest, contents.files, { kind: 'bundled', release: inventory.releaseDigest }, new AbortController().signal);
      missing.splice(missing.indexOf(reference), 1);
    }
    if (!missing.length) return;
  }
  throw new Error('The exact older plugin package is unavailable. Download its retained version or repair the matching application artifact before restoring. The current selection is unchanged.');
}
