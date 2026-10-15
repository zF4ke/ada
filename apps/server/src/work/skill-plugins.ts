import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { SkillError, SkillRoot } from './skill-metadata.ts';

const caches = ['openai-bundled', 'openai-primary-runtime'];
const inside = (root: string, path: string) => { const local = relative(root, path); return !isAbsolute(local) && local.split(/[\\/]/)[0] !== '..'; };

/** Inspect package manifests only. Discovery never starts plugin servers, hooks or installers. */
export async function codexPluginSkillRoots(codexHome: string, signal: AbortSignal) {
  const roots: SkillRoot[] = [], errors: SkillError[] = [];
  for (const cache of caches) {
    const cacheRoot = join(codexHome, 'plugins', 'cache', cache);
    const packages = await readdir(cacheRoot, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') errors.push({ path: cacheRoot, error: 'Plugin cache could not be read.' }); return [];
    });
    for (const entry of packages.filter(entry => entry.isDirectory())) {
      signal.throwIfAborted();
      const directory = join(cacheRoot, entry.name);
      const versions = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) {
        signal.throwIfAborted();
        const logical = join(directory, version), manifest = join(logical, '.codex-plugin', 'plugin.json');
        try {
          const packageRoot = await realpath(logical);
          const metadataPath = await realpath(manifest);
          if (!inside(packageRoot, metadataPath) || (await stat(metadataPath)).size > 262144) throw new Error('Invalid plugin manifest boundary or size.');
          const metadata = JSON.parse(await readFile(metadataPath, 'utf8')) as { name?: unknown; version?: unknown; license?: unknown; skills?: unknown };
          if (metadata.name !== entry.name || metadata.version !== version) throw new Error('Plugin identity does not match its cache directory.');
          const paths = typeof metadata.skills === 'string' ? [metadata.skills] : Array.isArray(metadata.skills) ? metadata.skills : [];
          for (const path of paths) {
            if (typeof path !== 'string' || isAbsolute(path) || !path.startsWith('./') || path.split(/[\\/]/).includes('..')) throw new Error('Plugin skill roots must stay inside their package.');
            const skillRoot = await realpath(resolve(packageRoot, path));
            if (!inside(packageRoot, skillRoot)) throw new Error('Plugin skill roots must stay inside their package.');
            roots.push({ path: skillRoot, scope: 'plugin', plugin: { name: entry.name, version, license: typeof metadata.license === 'string' ? metadata.license : 'Unspecified', cache, directory: packageRoot } });
          }
          break;
        } catch (error) {
          if (signal.aborted) throw error;
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') errors.push({ path: manifest, error: error instanceof Error ? error.message : 'Plugin manifest could not be read.' });
        }
      }
    }
  }
  return { roots, errors };
}
