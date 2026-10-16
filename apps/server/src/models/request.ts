import Ajv from 'ajv';
import { ModelError, object } from './json.ts';
import { leadingModelInstructions } from './message-instructions.ts';
import type { ModelGeneration } from './generation-policy.ts';
import { modelReasoningEfforts, type ModelReasoningEffort } from '../../../../packages/protocol/src/models.ts';

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } };
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type NativeContinuation = { connector: 'zen'; model: string; output: Record<string, unknown>[]; replayable?: boolean };
export type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | ContentPart[] | null; images?: { recordId: string; revisionId: string }[]; tool_call_id?: string; reasoning?: string; reasoning_details?: Record<string, unknown>[]; tool_calls?: ToolCall[]; refusal?: string; native?: NativeContinuation; local?: { baseUrl: string; model: string } };
export type ToolSchema = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };
const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const invalid = () => new ModelError('invalid_request', 'Invalid model messages or tool definitions.');

function contentPart(value: unknown): ContentPart {
  const part = object(value);
  if (part.type === 'text' && typeof part.text === 'string') return { type: 'text', text: part.text };
  if (part.type !== 'image_url') throw invalid();
  const image = object(part.image_url);
  if (typeof image.url !== 'string' || !/^(https:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/.test(image.url) ||
      (image.detail !== undefined && image.detail !== 'auto' && image.detail !== 'low' && image.detail !== 'high')) throw invalid();
  return { type: 'image_url', image_url: { url: image.url, ...(image.detail ? { detail: image.detail } : {}) } };
}

export function parseModelRequest(raw: unknown) {
  const input = object(raw);
  let generation: ModelGeneration | undefined;
  if (input.generation !== undefined) {
    const value = object(input.generation);
    if (value.maxOutputTokens !== undefined && (!Number.isSafeInteger(value.maxOutputTokens) || Number(value.maxOutputTokens) < 1) ||
        value.reasoningEffort !== undefined && !modelReasoningEfforts.includes(value.reasoningEffort as ModelReasoningEffort)) throw invalid();
    generation = { ...(value.maxOutputTokens !== undefined ? { maxOutputTokens: Number(value.maxOutputTokens) } : {}), ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as ModelReasoningEffort } : {}) };
  }
  if (input.sessionId !== undefined && (typeof input.sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.sessionId))) throw invalid();
  if (input.toolChoice !== undefined && input.toolChoice !== 'required') throw invalid();
  if (typeof input.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.id) ||
      typeof input.model !== 'string' || !Array.isArray(input.messages) || !input.messages.length ||
      (input.tools !== undefined && !Array.isArray(input.tools))) throw invalid();
  const messages: ChatMessage[] = input.messages.map(raw => {
    const value = object(raw), role = value.role;
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') throw invalid();
    const content = typeof value.content === 'string' ? value.content : Array.isArray(value.content) && value.content.length ? value.content.map(contentPart) : null;
    if (content === null && (role !== 'assistant' || value.content !== null)) throw invalid();
    if (Array.isArray(content) && role !== 'user' && content.some(part => part.type === 'image_url')) throw invalid();
    const message: ChatMessage = { role, content };
    if (value.images !== undefined) {
      if (role !== 'user' || !Array.isArray(value.images) || value.images.length < 1 || value.images.length > 4) throw invalid();
      message.images = value.images.map(raw => {
        const image = object(raw), uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
        if (typeof image.recordId !== 'string' || typeof image.revisionId !== 'string' || !uuid.test(image.recordId) || !uuid.test(image.revisionId) || Object.keys(image).some(key => !['recordId', 'revisionId'].includes(key))) throw invalid();
        return { recordId: image.recordId, revisionId: image.revisionId };
      });
    }
    if (role === 'tool') {
      if (typeof value.tool_call_id !== 'string' || !value.tool_call_id || typeof content !== 'string') throw invalid();
      message.tool_call_id = value.tool_call_id;
    }
    if (role === 'assistant') {
      if (value.local !== undefined) {
        const local = object(value.local);
        if (typeof local.baseUrl !== 'string' || typeof local.model !== 'string' || !local.model || local.model.length > 512) throw invalid();
        message.local = { baseUrl: local.baseUrl, model: local.model };
      }
      if (value.native !== undefined) {
        const native = object(value.native);
        if (native.connector !== 'zen' || typeof native.model !== 'string' || !native.model || !Array.isArray(native.output) || !native.output.length) throw invalid();
        if (native.replayable !== undefined && typeof native.replayable !== 'boolean') throw invalid();
        message.native = { connector: 'zen', model: native.model, output: native.output.map(item => structuredClone(object(item))), ...(native.replayable === false ? { replayable: false } : {}) };
      }
      for (const field of ['reasoning', 'refusal'] as const) {
        if (value[field] !== undefined && typeof value[field] !== 'string') throw invalid();
        if (typeof value[field] === 'string') message[field] = value[field];
      }
      if (value.reasoning_details !== undefined) {
        if (!Array.isArray(value.reasoning_details)) throw invalid();
        // These are provider continuation blocks. Preserve their order and fields verbatim.
        message.reasoning_details = value.reasoning_details.map(item => structuredClone(object(item)));
      }
      if (value.tool_calls !== undefined) {
        if (!Array.isArray(value.tool_calls) || !value.tool_calls.length) throw invalid();
        message.tool_calls = value.tool_calls.map(raw => {
          const call = object(raw), fn = object(call.function);
          if (call.type !== 'function' || typeof call.id !== 'string' || !call.id || typeof fn.name !== 'string' || !identifier.test(fn.name) || typeof fn.arguments !== 'string') throw invalid();
          return { id: call.id, type: 'function', function: { name: fn.name, arguments: fn.arguments } };
        });
      }
      if (content === null && !message.tool_calls?.length && !message.reasoning_details?.length && !message.refusal && !message.native) throw invalid();
    }
    return message;
  });
  const names = new Set<string>();
  const tools: ToolSchema[] = (input.tools ?? []).map(raw => {
    const tool = object(raw), fn = object(tool.function);
    if (tool.type !== 'function' || typeof fn.name !== 'string' || !identifier.test(fn.name) || names.has(fn.name) || typeof fn.description !== 'string') throw invalid();
    const parameters = object(fn.parameters);
    try { new Ajv({ strict: false }).compile(parameters); } catch { throw invalid(); }
    names.add(fn.name);
    return { type: 'function', function: { name: fn.name, description: fn.description, parameters } };
  });
  if (input.toolChoice === 'required' && !tools.length) throw invalid();
  return { id: input.id, model: input.model, messages: leadingModelInstructions(messages), tools, ...(typeof input.sessionId === 'string' ? { sessionId: input.sessionId } : {}),
    ...(input.toolChoice === 'required' ? { toolChoice: 'required' as const } : {}), ...(generation ? { generation } : {}) };
}
