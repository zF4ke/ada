import type { PreparedPluginOperation } from '../../../../packages/protocol/src/plugins.ts';
import type { ToolSchema } from '../models/request.ts';
import { plainObject, validDigest } from '../../../../packages/plugins/src/identity.ts';

/** Only the host adds this field, after validating the model's original arguments. */
export const pluginOperationField = '$adaPlugin';
export function admittedPluginOperation(request: unknown): PreparedPluginOperation | undefined {
  if (!plainObject(request) || !Object.hasOwn(request, pluginOperationField)) return;
  const value = request[pluginOperationField];
  if (!plainObject(value) || !plainObject(value.binding) || !plainObject(value.binding.package) || !validDigest(value.binding.package.digest) ||
      typeof value.binding.package.id !== 'string' || typeof value.binding.package.version !== 'string' || !Number.isSafeInteger(value.binding.generation) ||
      !Number.isSafeInteger(value.binding.grantRevision) || typeof value.binding.releaseDigest !== 'string' || !plainObject(value.tool) || typeof value.tool.id !== 'string' ||
      !plainObject(value.tool.input) || !plainObject(value.arguments) || !Array.isArray(value.resources)) throw new Error('Invalid admitted plugin operation.');
  return value as PreparedPluginOperation;
}
export const pluginToolSchema = (entry: { name: string; tool: PreparedPluginOperation['tool'] }): ToolSchema => ({ type: 'function', function: { name: entry.name, description: entry.tool.description, parameters: entry.tool.input } });
