import type { ToolSchema } from '../models/request.ts';
export const mcpTools: ToolSchema[] = [
  { type: 'function', function: { name: 'mcp_discover', description: 'List configured MCP server metadata without starting anything. Pass an enabled server ID to connect and discover its current model-visible tool schemas on demand. No credentials are returned. Run alone.', parameters: { type: 'object', properties: { server: { type: 'string' } }, required: [], additionalProperties: false } } },
  { type: 'function', function: { name: 'mcp_call', description: 'Call a discovered tool on an explicitly enabled MCP server through Ada admission. Arguments are checked against its current schema. Tool content, structured results and images are preserved. A cancelled dispatched call may have effects; inspect before retrying. Run alone.', parameters: { type: 'object', properties: { server: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'object', additionalProperties: true } }, required: ['server', 'tool', 'arguments'], additionalProperties: false } } },
];
export const mcpToolNames = new Set(mcpTools.map(tool => tool.function.name));
