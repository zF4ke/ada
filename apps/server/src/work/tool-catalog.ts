import type { ToolSchema } from '../models/request.ts';
import { browserToolNames } from './browser-schema.ts';
import { screenToolNames } from './screen-schema.ts';
import { toolkitToolNames } from '../toolkit/tools.ts';
import { selfChangeToolNames } from '../self-change/tools.ts';
import { delegationToolNames } from './delegation.ts';
import { diagnosticToolNames } from './diagnostic-tools.ts';
import { javascriptToolNames } from './javascript/schema.ts';
import { mcpToolNames } from '../mcp/tools.ts';
import { mediaToolNames } from '../media/tools.ts';

const families = [
  { id: 'google', description: 'Find and schedule Google Calendar events and Google Tasks. Search both for entries shown in the Calendar interface. Changes require owner instructions and separately granted write access.', names: new Set(['calendar_list', 'calendar_events', 'calendar_task_lists', 'calendar_tasks', 'calendar_write_event', 'calendar_write_task']) },
  { id: 'discord', description: 'Read the owner-connected Discord account, guilds, active DMs, relationships and scoped messages; retain selected messages as imported evidence.', names: new Set(['discord_read', 'capture_discord_messages']) },
  { id: 'media', description: 'Generate or edit images, transcribe audio and synthesize speech with the owner-configured media API account.', names: mediaToolNames },
  { id: 'plugins', description: 'Discover installed plugin dependencies and call explicitly enabled MCP tools through persistent connections.', names: mcpToolNames },
  { id: 'javascript', description: 'Run persistent Node JavaScript with retained variables, awaited imports, structured output and owned cancellation.', names: javascriptToolNames },
  { id: 'diagnostics', description: 'Find server host paths, inspect Ada failures, and read or search saved T3 Code and Codex threads.', names: diagnosticToolNames },
  { id: 'browser', description: 'Open and inspect web pages, interact with sites and transfer browser files.', names: browserToolNames },
  { id: 'screen', description: 'Find desktop apps, inspect guarded screen observations, or use a qualified native background workspace while the owner uses the PC.', names: new Set([...screenToolNames, 'find_application', 'launch_application', 'inspect_image', 'background_workspace']) },
  { id: 'imports', description: 'Retain original files, images and structured or saved external conversations.', names: new Set(['import_image', 'import_asset', 'prepare_discord_import', 'import_sources', 'import_external_thread']) },
  { id: 'documents', description: 'Extract documents, render PDF pages, inspect images and connect artifact builder runtimes.', names: new Set(['extract_document', 'render_document_page', 'inspect_image', 'load_workspace_dependencies']) },
  { id: 'toolkit', description: 'Build and use personal programs, or launch a registered independent project.', names: new Set([...toolkitToolNames, 'launch_external_project']) },
  { id: 'self-change', description: 'Inspect Ada\'s change contract, prepare and verify source changes, checkpoints and runtime adoption.', names: new Set([...selfChangeToolNames, 'create_checkpoint']) },
  { id: 'delegation', description: 'Create child tasks, coordinate related work and verify their artifacts.', names: delegationToolNames },
] as const;
export type ToolFamily = { id: string; description: string; tools: string[] };
export type ToolDiscoveryResult = { loaded: string[]; families: ToolFamily[] };

export function registeredDeferredTools(): string[] { return [...new Set(families.flatMap(family => [...family.names]))].sort(); }

function availableFamilies(eligible: readonly (ToolSchema | string)[]): ToolFamily[] {
  const names = new Set(eligible.map(tool => typeof tool === 'string' ? tool : tool.function.name));
  return families.map(family => ({ id: family.id, description: family.description, tools: [...family.names].filter(name => names.has(name)).sort() }))
    .filter(family => family.tools.length);
}

/** Discovery changes schema exposure only. The caller supplies the current authority-eligible catalog. */
export function resolveToolDiscovery(args: unknown, eligible: readonly (ToolSchema | string)[]): ToolDiscoveryResult {
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['families', 'names'].includes(key))) throw new Error('Use discover_tools with families or exact tool names.');
  const request = args as { families?: unknown; names?: unknown };
  const available = availableFamilies(eligible), names = new Set(available.flatMap(family => family.tools));
  const requested = (value: unknown): string[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string') || new Set(value).size !== value.length) throw new Error('Tool discovery selections must be arrays of unique names.');
    return value;
  };
  const selectedFamilies = requested(request.families), selectedNames = requested(request.names);
  for (const id of selectedFamilies) if (!available.some(family => family.id === id)) throw new Error(`Tool family ${id} is unavailable for this task. Available families: ${available.map(family => family.id).join(', ')}.`);
  for (const name of selectedNames) if (!names.has(name)) throw new Error(`Deferred tool ${name} is unavailable for this task. Use the exact names listed by discover_tools.`);
  const loaded = [...new Set([...selectedNames, ...available.filter(family => selectedFamilies.includes(family.id)).flatMap(family => family.tools)])].sort();
  return { loaded, families: available };
}

/** Core tools remain direct. Specialized families are visible and explicitly discoverable on every model route. */
export function taskToolCatalog(eligible: ToolSchema[], discovered: readonly string[] = []): ToolSchema[] {
  const available = availableFamilies(eligible);
  if (!available.length) return eligible;
  const deferred = new Set(available.flatMap(family => family.tools)), loaded = new Set(discovered);
  const discovery: ToolSchema = { type: 'function', function: { name: 'discover_tools',
    description: `Load specialized tools for the next model request by family or exact name. Empty arguments list all available families. Loaded tools stay available for this task across restart, history compaction and steering. Discovery does not authorize actions. Call alone. Available families:\n${available.map(family => `${family.id}: ${family.description} Tools: ${family.tools.join(', ')}.`).join('\n')}`,
    parameters: { type: 'object', additionalProperties: false, required: [], properties: {
      families: { type: 'array', uniqueItems: true, maxItems: available.length, items: { type: 'string', enum: available.map(family => family.id) } },
      names: { type: 'array', uniqueItems: true, maxItems: deferred.size, items: { type: 'string', enum: [...deferred].sort() } },
    } },
  } };
  return [...eligible.filter(tool => !deferred.has(tool.function.name) || loaded.has(tool.function.name)), discovery];
}
