import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EnginePackages } from '../../../server/src/self-change/engine-packages.ts';
import { RuntimeReleases, sameRelease } from '../../../server/src/self-change/releases.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';

async function excluded(data: string, component: 'engine' | 'runtime', reference: ReleaseReference) {
  const names = component === 'engine'
    ? [join(data, 'desktop', 'engine-installed.json'), join(data, 'engine-releases', 'desktop-failed.json')]
    : ['installed', 'failed'].map(name => join(data, 'desktop', `runtime-${name}.json`));
  for (const path of names) {
    const marker = await readFile(path, 'utf8').then(text => JSON.parse(text) as { reference: ReleaseReference | null })
      .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (marker && sameRelease(marker.reference, reference)) return true;
  }
  return false;
}

/** Freeze the running client into the installation before replacing the shared server selection. */
export async function retainedClient(data: string, installed: string, engine: ReleaseReference | null, runtime: ReleaseReference | null) {
  let root = installed;
  if (engine && !await excluded(data, 'engine', engine)) root = (await new EnginePackages(data).verify(engine)).root;
  let overlay: string | null = null;
  let pluginHostOverlay: string | null = null;
  if (runtime && !await excluded(data, 'runtime', runtime)) {
    const active = await new RuntimeReleases(data).verify(runtime);
    if (active.release.metadata.desktop) {
      const desktop = JSON.parse(await readFile(join(root, 'resources', 'app', 'desktop.json'), 'utf8')) as { electron: string };
      if (desktop.electron !== active.release.metadata.desktop.electron) throw new Error('The retained client requires a different Electron version. Update both components together.');
      overlay = join(active.root, 'desktop');
      const metadata = await readFile(join(overlay, 'desktop.json'), 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error; }) as { build?: { sourceHash?: string }; composition?: unknown } | null;
      if (active.release.files.some(file => file.path === 'plugin-host/builtin-inventory.json')) {
        const inventory = JSON.parse(await readFile(join(active.root, 'plugin-host/builtin-inventory.json'), 'utf8')) as { releaseDigest?: string };
        if (!metadata?.build?.sourceHash || inventory.releaseDigest !== metadata.build.sourceHash || metadata.build.sourceHash !== active.release.metadata.desktop.sourceHash) throw new Error('The retained client plugin runtime does not match its desktop release. Update both components together.');
        pluginHostOverlay = join(active.root, 'plugin-host');
      } else if (metadata?.composition) throw new Error('The retained client has no matching plugin runtime. Update both components together.');
    }
  }
  return { root, overlay, pluginHostOverlay };
}
