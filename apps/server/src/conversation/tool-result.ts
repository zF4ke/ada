import { boundedModelToolResult } from '../knowledge/model-preview.ts';
import { ModelError } from '../models/json.ts';
export { boundedModelToolResult as boundedInterpreterToolResult } from '../knowledge/model-preview.ts';

/** A read preview failure goes back to the actor, with the ordinary bounded repair limit. */
export function interpreterReadResult(tool: string, value: unknown, maxBytes: number) {
  try { return { value: boundedModelToolResult(tool, value, maxBytes), rejected: false }; }
  catch (error) {
    if (!(error instanceof ModelError) || error.code !== 'input_limit') throw error;
    const original = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const locators = Object.fromEntries(['recordId', 'revisionId', 'taskId'].flatMap(key => typeof original[key] === 'string' && original[key].length <= 128 ? [[key, original[key]]] : []));
    return { rejected: true, value: { error: { code: 'result_too_large', tool,
      message: 'The read result could not fit in the available context. Read a smaller page, use a narrower query, or inspect one exact record before continuing.' }, ...locators } };
  }
}
