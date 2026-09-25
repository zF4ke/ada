import Ajv from 'ajv';
import type { ToolkitManifest, ToolkitResponse } from '../../../../packages/protocol/src/toolkit.ts';
import { isDeepStrictEqual } from 'node:util';

const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
export const toolkitId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
export function validateManifest(value: unknown): ToolkitManifest {
  if (!object(value) || value.format !== 1 || !toolkitId(value.id) || !text(value.name) || !text(value.purpose) ||
    typeof value.version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value.version) ||
    !text(value.entry) || !Array.isArray(value.files) || !value.files.length || !value.files.every(text) || new Set(value.files).size !== value.files.length || !value.files.includes(value.entry) ||
    !/\.(mjs|cjs|js)$/.test(value.entry) || !object(value.stateSchema) || !('initialState' in value) || !Array.isArray(value.actions) || !value.actions.length ||
    !Array.isArray(value.checks) || !value.checks.length) throw new Error('Invalid toolkit manifest.');
  if (value.view !== undefined && (!object(value.view) || Object.keys(value.view).some(key => key !== 'entry') || !text(value.view.entry) || !value.files.includes(value.view.entry) || !/\.html$/.test(value.view.entry))) throw new Error('The application view must be an HTML file in its bundle.');
  const ajv = new Ajv({ strict: false });
  if (!ajv.compile(value.stateSchema)(value.initialState)) throw new Error('The initial application state does not match its schema.');
  const names = new Set<string>();
  for (const action of value.actions) {
    if (!object(action) || !toolkitId(action.name) || names.has(action.name) || !text(action.description) || !object(action.input) || !object(action.output)) throw new Error('Invalid toolkit action.');
    names.add(action.name); ajv.compile(action.input); ajv.compile(action.output);
  }
  const manifest = value as ToolkitManifest;
  const covered = new Set<string>();
  for (const check of manifest.checks) {
    if (!object(check) || !text(check.name) || !names.has(check.action)) throw new Error('Invalid toolkit operation check.');
    validateInput(manifest, check.action, check.input, check.state);
    validateResponse(manifest, check.action, check.expected); covered.add(check.action);
  }
  if ([...names].some(name => !covered.has(name))) throw new Error('Every toolkit action needs an observable operation check.');
  return structuredClone(manifest);
}
export function validateInput(manifest: ToolkitManifest, action: string, input: unknown, state: unknown) {
  const definition = manifest.actions.find(item => item.name === action), ajv = new Ajv({ strict: false });
  if (!definition || !ajv.compile(definition.input)(input) || !ajv.compile(manifest.stateSchema)(state)) throw new Error('The toolkit input or state does not match its schema.');
}
export function validateResponse(manifest: ToolkitManifest, action: string, value: unknown): ToolkitResponse {
  const definition = manifest.actions.find(item => item.name === action), ajv = new Ajv({ strict: false });
  if (!object(value) || !['state', 'result', 'events'].every(key => key in value) || Object.keys(value).some(key => !['state', 'result', 'events'].includes(key)) || !definition ||
    !ajv.compile(manifest.stateSchema)(value.state) || !ajv.compile(definition.output)(value.result) || !Array.isArray(value.events) ||
    value.events.some(event => !object(event) || !toolkitId(event.type) || !('value' in event))) throw new Error('The toolkit returned an invalid state, result, or change event.');
  return value as ToolkitResponse;
}
export const sameToolkitResponse = (expected: ToolkitResponse, actual: ToolkitResponse) => isDeepStrictEqual(expected, actual);
