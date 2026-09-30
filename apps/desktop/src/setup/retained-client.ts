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
  if (runtime && !await excluded(data, 'runtime', runtime)) {
    const active = await new RuntimeReleases(data).verify(runtime);
    if (active.release.metadata.desktop) {
      const desktop = JSON.parse(await readFile(join(root, 'resources', 'app', 'desktop.json'), 'utf8')) as { electron: string };
      if (desktop.electron !== active.release.metadata.desktop.electron) throw new Error('The retained client requires a different Electron version. Update both components together.');
      overlay = join(active.root, 'desktop');
    }
  }
  return { root, overlay };
}
