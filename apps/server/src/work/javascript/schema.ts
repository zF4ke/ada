import type { ToolSchema } from '../../models/request.ts';
import { javascriptPolicy as policy } from './protocol.ts';

const identity = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const yieldTime = { type: 'integer', minimum: 0, maximum: policy.maximumYieldMs };
export const javascriptTools: ToolSchema[] = [
  { type: 'function', function: { name: 'javascript',
    description: 'Evaluate JavaScript in an owned persistent Node session for this task. Top-level variables and awaited imports survive later calls while this server runs. Omit session_id to create or reuse this task session. Use console.log or nodeRepl.write for output and await nodeRepl.emitImage with image bytes for an image file reference. Returns structured output and the last expression. A yielded cell must be polled before another evaluation. Stop, reset, task completion or server restart discard variables and cancel owned descendants; code is never replayed automatically. Node has normal user access, like shell tools. Do not start local inference. Call alone.',
    parameters: { type: 'object', additionalProperties: false, required: ['code'], properties: {
      code: { type: 'string', minLength: 1, maxLength: policy.codeCharacters }, session_id: identity,
      yield_time_ms: yieldTime, timeout_ms: { type: 'integer', minimum: 1, maximum: policy.maximumTimeoutMs },
    } } } },
  { type: 'function', function: { name: 'javascript_poll',
    description: 'Wait for an existing JavaScript cell and read new structured output. Use the exact session_id and cell_id returned by javascript. Does not evaluate code. cancel:true terminates the session, all variables and owned processes. Completed observations remain in task history and can be recovered by operationId. Call alone.',
    parameters: { type: 'object', additionalProperties: false, required: ['session_id', 'cell_id'], properties: {
      session_id: identity, cell_id: identity, yield_time_ms: yieldTime, cancel: { type: 'boolean' },
    } } } },
  { type: 'function', function: { name: 'javascript_reset',
    description: 'Close this task JavaScript session and cancel its owned process tree. Discards all variables, imported objects and unfinished evaluation. Returns confirmed process cleanup or an uncertain result. Later javascript calls create a fresh session. Call alone.',
    parameters: { type: 'object', additionalProperties: false, required: ['session_id'], properties: { session_id: identity } } } },
];
export const javascriptToolNames = new Set(javascriptTools.map(tool => tool.function.name));
