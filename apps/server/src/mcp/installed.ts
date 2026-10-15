import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pluginMcp } from './discovery.ts';
import { mcpPolicy } from './types.ts';

/** Cache inspection reports declarations only. It does not enable or run installed plugins. */
export async function installedMcpPlugins(directory: string, signal: AbortSignal, codexHome = process.env.CODEX_HOME ?? join(homedir(), '.codex')) {
  const plugins: { name: string; version: string; path: string; declaredServers: string[]; status: string }[] = [];
  const errors: { source: string; message: string }[] = [];
  for (const cache of ['openai-bundled', 'openai-primary-runtime', 'openai-curated-remote']) {
    const root = join(codexHome, 'plugins', 'cache', cache);
    const packages = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const package_ of packages.filter(entry => entry.isDirectory()).slice(0, mcpPolicy.maximumServers)) {
      signal.throwIfAborted();
      const packageRoot = join(root, package_.name);
      const versions = (await readdir(packageRoot, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort((a,b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) {
        const path = join(packageRoot, version);
        try {
          let manifest: { name?: string; version?: string } | undefined;
          for (const file of [join(path, 'plugin.json'), join(path, '.codex-plugin', 'plugin.json')]) {
            try { if ((await stat(file)).size > mcpPolicy.maximumConfigBytes) throw new Error('Plugin manifest exceeds its limit.'); manifest = JSON.parse(await readFile(file, 'utf8')); break; }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
          }
          if (!manifest) continue;
          const result = await pluginMcp(path, join(directory, 'plugins', package_.name), false);
          plugins.push({ name: manifest.name ?? package_.name, version: manifest.version ?? version, path, declaredServers: result.servers.map(server => server.id), status: result.servers.length ? 'Configure and enable in Ada to use this plugin runtime.' : 'No portable MCP server declaration. Skills or app-backed capabilities may use a different runtime.' });
          errors.push(...result.errors); break;
        } catch { errors.push({ source: path, message: 'Installed plugin metadata could not be inspected.' }); }
      }
    }
  }
  return { plugins, errors };
}
