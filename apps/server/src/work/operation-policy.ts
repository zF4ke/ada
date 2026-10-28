import { selfChangeToolNames } from '../self-change/tools.ts';
import { toolkitToolNames } from '../toolkit/tools.ts';
import { contextToolNames } from '../knowledge/tools.ts';
import { delegationToolNames } from './delegation.ts';
import { screenToolNames } from './screen-schema.ts';
import { javascriptToolNames } from './javascript/schema.ts';
import { mcpToolNames } from '../mcp/tools.ts';
import { mediaToolNames } from '../media/tools.ts';
import { pluginLibraryToolNames } from '../plugins/task-tools.ts';

/** These operations own a multi-step protocol or publish a result atomically. */
const standalone = new Set([
  ...selfChangeToolNames, ...toolkitToolNames, ...contextToolNames, ...delegationToolNames,
  ...screenToolNames, ...javascriptToolNames, ...mcpToolNames, ...mediaToolNames,
  ...pluginLibraryToolNames,
  'research_web',
  'revise_knowledge', 'consolidate_knowledge', 'report_memory_insight', 'import_sources', 'import_external_thread',
  'wait_for_update', 'load_workspace_dependencies', 'extract_document', 'find_document', 'render_document_page',
  'import_image', 'import_asset', 'inspect_image', 'create_checkpoint', 'read_task_history', 'compact_task_context',
  'browser_upload', 'browser_download', 'browser_handoff', 'launch_external_project', 'launch_application',
]);
export const requiresStandaloneOperation = (name: string, plugins: readonly { name: string; tool: { standalone: boolean } }[] = []) => standalone.has(name) || plugins.some(entry => entry.name === name && entry.tool.standalone);
