import { isAbsolute } from 'node:path';
import { mcpPolicy, type McpServer } from './types.ts';
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 8192 && !value.includes('\0');
const mapping = (value: unknown) => {
  if (value === undefined) return {};
  if (!object(value) || Object.values(value).some(item => typeof item !== 'string' || item.includes('\0'))) throw new Error('MCP environment and headers must be string maps using environment or credential references.');
  return value as Record<string, string>;
};
export function parseMcpServer(id: string, value: unknown, source: string, root: string, enabled = false): McpServer {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,191}$/.test(id) || !object(value)) throw new Error('Invalid MCP server identity or configuration.');
  const base = { id, enabled, source, ...(value.oauth ? { oauth: true } : {}) };
  if (text(value.command)) {
    const args = value.args ?? [];
    if (!Array.isArray(args) || args.length > 128 || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) throw new Error('MCP arguments must be a structured string array.');
    const cwd = value.cwd ?? root;
    if (!text(cwd) || !isAbsolute(cwd)) throw new Error('MCP working directory must be absolute.');
    return { ...base, transport: { type: 'stdio', command: value.command, args, cwd, env: mapping(value.env) } };
  }
  if (text(value.url)) {
    const url = new URL(value.url);
    if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('MCP HTTP requires HTTPS or loopback HTTP without embedded credentials.');
    if (value.type && !['http', 'streamable-http'].includes(String(value.type))) throw new Error('This MCP transport is unsupported. Use stdio or Streamable HTTP.');
    const headers = mapping(value.headers);
    if (Object.keys(headers).some(name => /^(host|accept|content-type|content-length|mcp-session-id|mcp-protocol-version|connection|transfer-encoding|upgrade)$/i.test(name))) throw new Error('MCP protocol headers are managed by the transport.');
    return { ...base, transport: { type: 'streamable-http', url: url.toString(), headers } };
  }
  throw new Error('MCP server requires a stdio command or Streamable HTTP URL.');
}
export function parseServerMap(value: unknown, source: string, root: string, activation: 'explicit' | 'plugin-enabled' | 'disabled') {
  if (!object(value)) throw new Error('MCP server map is missing.');
  const entries = Object.entries(value);
  if (entries.length > mcpPolicy.maximumServers) throw new Error('MCP server map exceeds its limit.');
  const servers: McpServer[] = [], errors: { source: string; message: string }[] = [];
  for (const [id, raw] of entries) {
    try { servers.push(parseMcpServer(id, raw, source, root, object(raw) && (activation === 'explicit' ? raw.enabled === true : activation === 'plugin-enabled' && raw.enabled !== false))); }
    catch (error) { errors.push({ source: `${source}#${id}`, message: error instanceof Error ? error.message : 'Invalid MCP server.' }); }
  }
  return { servers, errors };
}
export function modelVisible(tool: { _meta?: Record<string, unknown> }) {
  const ui = tool._meta?.ui;
  if (!object(ui) || !Array.isArray(ui.visibility)) return true;
  return ui.visibility.includes('model');
}
