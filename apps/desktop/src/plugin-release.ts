import { join, resolve } from 'node:path';
import type { ReleaseReference } from '../../../packages/protocol/src/self-change.ts';

/** Bind local plugins to the code actually loaded, independently of a retained server selection. */
export function desktopPluginReleaseDigest(directory: string, codeDirectory: string, sourceHash: string, runtime: ReleaseReference | null, engine: ReleaseReference | null) {
  const samePath = (path: string) => resolve(path).toLowerCase() === resolve(codeDirectory).toLowerCase();
  if (runtime && samePath(join(directory, 'runtime-releases', runtime.id, 'desktop'))) return runtime.hash;
  if (engine && ['app', 'manager'].some(role => samePath(join(directory, 'engine-releases', engine.id, 'package', 'resources', role)))) return engine.hash;
  return sourceHash;
}
