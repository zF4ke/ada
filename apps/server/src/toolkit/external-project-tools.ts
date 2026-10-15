import type { ToolSchema } from '../models/request.ts';
export const externalProjectsTool: ToolSchema = { type: 'function', function: {
  name: 'inspect_external_projects', description: 'List independent projects registered on this server PC, their verified source folders, documentation and installed launcher status. Use this to learn about Cloak, Vox or another registered project when relevant. Listing does not launch apps or activate audio.',
  parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
} };
export const launchExternalProjectTool: ToolSchema = { type: 'function', function: {
  name: 'launch_external_project', description: 'Launch a registered independent app by its exact ID from inspect_external_projects. Uses its configured executable and arguments. This dispatch receipt does not establish that its window is ready; inspect it when the request requires that. Does not activate audio or modify the project. Call alone.',
  parameters: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,63}$' } }, additionalProperties: false, required: ['id'] },
} };
