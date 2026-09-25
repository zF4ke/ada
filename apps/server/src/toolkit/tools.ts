import type { ToolSchema } from '../models/request.ts';
const tool = (name: string, description: string, properties: Record<string, unknown>, required = Object.keys(properties)): ToolSchema => ({ type: 'function', function: {
  name, description, parameters: { type: 'object', properties, required, additionalProperties: false },
} });
const application = { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' };
export const toolkitTools = [
  tool('toolkit_contract', 'Read the program protocol, manifest format, and verification requirements before building a missing capability. Run alone.', {}),
  tool('list_toolkit', 'List verified toolkit versions, their purpose, available actions, and active version. Run alone.', {}),
  tool('toolkit_state', 'Read authoritative application state, its current version and revision, action schemas, and up to 100 change events after a cursor. Run alone.', { application, after: { type: 'integer', minimum: 0 } }, ['application']),
  tool('toolkit_action', 'Run a verified toolkit action against the exact observed application revision. Ada commits returned state and change events atomically with this operation outcome. Re-read state after a conflict. Run alone.', { application, releaseId: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 }, action: application, input: {} }),
  tool('register_toolkit', 'Validate and register a versioned local Node program built in this task workspace. Read toolkit development instructions first. Every action runs its manifest checks with disposable state before the version becomes available. Existing application data is preserved. Run alone.', { manifestPath: { type: 'string' }, expectedRevision: { type: ['integer', 'null'], minimum: 1 } }),
  tool('restore_toolkit', 'Activate a previously verified toolkit release while preserving current application data. Use an observed release from list_toolkit and the current state revision. Rejects versions whose schema cannot read current data. Does not undo external effects. Run alone, then verify the required behavior.', { application, releaseId: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 1 } }),
];
export const toolkitToolNames = new Set(toolkitTools.map(tool => tool.function.name));
