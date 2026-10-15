import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseServerMap } from './config.ts';
import { mcpPolicy, type McpConfiguration } from './types.ts';
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const inside = (root: string, path: string) => { const local = relative(root, path); return !isAbsolute(local) && local.split(/[\\/]/)[0] !== '..'; };
async function json(path: string) { if ((await stat(path)).size > mcpPolicy.maximumConfigBytes) throw new Error('MCP configuration exceeds its size limit.'); try { return JSON.parse(await readFile(path, 'utf8')); } catch { throw new Error('MCP configuration contains invalid JSON.'); } }
export async function pluginMcp(root: string, dataRoot: string, enabled: boolean): Promise<McpConfiguration> {
  const packageRoot = await realpath(root);
  let manifest: Record<string, unknown> | undefined;
  for (const path of [join(root, 'plugin.json'), join(root, '.codex-plugin', 'plugin.json')]) {
    try { const actual = await realpath(path); if (!inside(packageRoot, actual)) throw new Error('Plugin manifest leaves its package.'); manifest = await json(actual); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  if (!object(manifest)) throw new Error('Plugin has no readable portable or legacy manifest.');
  const files = typeof manifest.mcpServers === 'string' ? [manifest.mcpServers] : ['mcp.json', '.mcp.json'];
  for (const file of files) {
    if (isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('Plugin MCP configuration must stay inside its package.');
    try {
      const actual = await realpath(resolve(root, file)); if (!inside(packageRoot, actual)) throw new Error('Plugin MCP configuration leaves its package.');
      let value = await json(actual);
      value = JSON.parse(JSON.stringify(value).replaceAll('${PLUGIN_ROOT}', packageRoot.replaceAll('\\', '\\\\')).replaceAll('${CLAUDE_PLUGIN_ROOT}', packageRoot.replaceAll('\\', '\\\\')).replaceAll('${PLUGIN_DATA}', dataRoot.replaceAll('\\', '\\\\')));
      const entries = object(value) && object(value.mcpServers) ? value.mcpServers : value;
      const result = parseServerMap(entries, actual, packageRoot, enabled ? 'plugin-enabled' : 'disabled');
      result.servers.forEach(server => { server.dataDirectory = dataRoot; }); return result;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  if (object(manifest.mcpServers)) return parseServerMap(manifest.mcpServers, root, packageRoot, enabled ? 'plugin-enabled' : 'disabled');
  return { servers: [], errors: [] };
}
export async function readMcpConfiguration(directory: string): Promise<McpConfiguration> {
  const result: McpConfiguration = { servers: [], errors: [] }, path = join(directory, 'mcp.json');
  let config: unknown;
  try { config = await json(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return result; throw error; }
  if (!object(config) || config.version !== 1) throw new Error('Unsupported Ada MCP configuration.');
  const own = parseServerMap(config.servers ?? {}, path, directory, 'explicit'); result.servers.push(...own.servers); result.errors.push(...own.errors);
  if (config.plugins !== undefined && (!Array.isArray(config.plugins) || config.plugins.length > mcpPolicy.maximumServers)) throw new Error('Invalid configured MCP plugins.');
  for (const plugin of (config.plugins ?? []) as unknown[]) {
    if (!object(plugin) || typeof plugin.path !== 'string' || !isAbsolute(plugin.path)) { result.errors.push({ source: path, message: 'Plugin paths must be explicit absolute directories.' }); continue; }
    try { const loaded = await pluginMcp(plugin.path, join(directory, 'plugins', typeof plugin.id === 'string' ? plugin.id.replace(/[^a-z0-9-]/gi, '_') : 'data'), plugin.enabled === true); result.servers.push(...loaded.servers); result.errors.push(...loaded.errors); }
    catch (error) { result.errors.push({ source: plugin.path, message: error instanceof Error ? error.message : 'Plugin metadata unavailable.' }); }
  }
  const seen = new Set<string>();
  for (const server of result.servers) { if (seen.has(server.id)) throw new Error('MCP server IDs must be unique across configured plugins.'); seen.add(server.id); }
  return result;
}
