import Ajv from 'ajv';
import { toolSchemaIssues } from './tool-schema-issues.ts';
import { modelResponse, modelConnectionPolicy } from './connection.ts';
import { reportedToolNameIssues, retainRejectedToolContinuation } from './rejected-tool-continuation.ts';
import type { ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { ModelError, ToolProposalError, number, object } from './json.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import { readSse } from './sse.ts';
import { unknownUsage, type ModelStreamEvent } from './stream.ts';
import type { ModelGeneration } from './generation-policy.ts';

type Item = Record<string, unknown>;
type StreamedItem = { id: string; type: unknown; name?: unknown; callId?: unknown; arguments: string; done?: Item };
type Request = { model: string; messages: ChatMessage[]; tools?: ToolSchema[]; attemptId: string; sessionId: string; generation?: ModelGeneration };
const invalid = (message: string) => new ModelError('invalid_stream', message);
const text = (value: unknown): string => { if (typeof value !== 'string') throw invalid('Zen returned invalid response text.'); return value; };

/** Only Ada's function tools are admitted. Native reasoning stays opaque and ordered. */
function outputItem(value: unknown): Item {
  const item = object(value);
  if (typeof item.id !== 'string' || !item.id || !['reasoning', 'message', 'function_call'].includes(String(item.type))) throw invalid('Zen returned an unsupported output item.');
  if (item.type === 'function_call' && (typeof item.call_id !== 'string' || !item.call_id || typeof item.name !== 'string' || !item.name || typeof item.arguments !== 'string')) throw invalid('Zen returned an invalid tool call.');
  if (item.type === 'message' && (item.role !== 'assistant' || !Array.isArray(item.content) || item.content.some(raw => !['output_text', 'refusal'].includes(String(object(raw).type))))) throw invalid('Zen returned an invalid assistant message.');
  return structuredClone(item);
}
function displayed(output: Item[]) {
  let content = '', refusal = '';
  for (const item of output) if (item.type === 'message') for (const raw of item.content as unknown[]) {
    const part = object(raw);
    if (part.type === 'output_text') content += text(part.text);
    if (part.type === 'refusal') refusal += text(part.refusal);
  }
  return { content, refusal };
}
function completedOutput(response: Item, terminalType: string, items: Map<number, StreamedItem>, streamed: string) {
  if (!Array.isArray(response.output) || response.status !== (terminalType === 'response.completed' ? 'completed' : 'incomplete')) throw invalid('Zen returned invalid completion evidence.');
  const output = response.output.map(outputItem), identities = new Set<string>();
  for (const [index, partial] of items) {
    const final = output[index];
    if (!final || partial.id !== final.id || partial.type !== final.type || partial.name !== final.name || partial.callId !== final.call_id || partial.done && JSON.stringify(partial.done) !== JSON.stringify(final) || partial.arguments && partial.arguments !== final.arguments) throw invalid('Zen completion does not match streamed output.');
  }
  for (const item of output) { if (identities.has(String(item.id))) throw invalid('Zen repeated output identity.'); identities.add(String(item.id)); }
  if (terminalType === 'response.completed' && output.some(item => item.status !== undefined && item.status !== 'completed')) throw invalid('Zen completed a response with unfinished output.');
  const display = displayed(output);
  if (!display.content.startsWith(streamed)) throw invalid('Zen completion does not match streamed text.');
  return { output, display };
}
export function zenInput(request: Pick<Request, 'model' | 'messages'>): Item[] {
  const input: Item[] = [], pending = new Set<string>();
  for (const message of request.messages) {
    if (message.role === 'tool') {
      if (!message.tool_call_id || !pending.delete(message.tool_call_id)) throw new ModelError('continuation_mismatch', 'The tool result does not match a pending Zen call.');
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: message.content }); continue;
    }
    if (pending.size) throw new ModelError('continuation_mismatch', 'Finish the pending tool results before continuing.');
    if (message.native) {
      if (message.role !== 'assistant' || message.native.connector !== 'zen' || message.native.model !== request.model) throw new ModelError('continuation_mismatch', 'Rebuild context before changing models.');
      if (message.native.replayable === false) throw new ModelError('continuation_mismatch', 'Rebuild context from retained evidence after an incomplete or refused tool proposal.');
      for (const raw of message.native.output) {
        const item = outputItem(raw);
        if (item.type === 'function_call') {
          const id = String(item.call_id);
          if (pending.has(id)) throw invalid('Duplicate native call identity.');
          pending.add(id);
        }
        input.push(item);
      }
      continue;
    }
    if (message.reasoning || message.reasoning_details?.length || message.tool_calls?.length || message.refusal) throw new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
    if (message.content === null) throw new ModelError('invalid_request', 'A message has no content.');
    const content = typeof message.content === 'string' ? [{ type: message.role === 'assistant' ? 'output_text' : 'input_text', text: message.content }] : message.content.map(part => part.type === 'text'
      ? { type: message.role === 'assistant' ? 'output_text' : 'input_text', text: part.text }
      : { type: 'input_image', image_url: part.image_url.url, detail: part.image_url.detail ?? 'auto' });
    input.push({ role: message.role, content });
  }
  if (pending.size) throw new ModelError('continuation_mismatch', 'Provide every pending tool result before continuing.');
  return input;
}
function usage(raw: unknown): ModelUsage {
  const value = object(raw);
  return { ...unknownUsage(), inputTokens: number(value.input_tokens), outputTokens: number(value.output_tokens), native: structuredClone(value) };
}
async function httpError(response: Response) {
  let type = '';
  try { const body = object(await response.json()), error = object(body.error); type = String(error.type ?? error.code ?? ''); } catch { /* Do not expose a reflected request or key in provider error text. */ }
  if (response.status === 403 && type === 'FreeTierError') return new ModelError('eligibility', 'Zen refused the free model: the free tier only works from inside OpenCode itself. Replays with copied headers, anonymous access or this key are refused the same way. Use the paid OpenRouter contributor route or run the request through the installed opencode client.');
  if (response.status === 402) return new ModelError('eligibility', 'Zen reports insufficient account funds for this paid model.');
  const retry = response.headers.get('retry-after');
  const milliseconds = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : retry ? Math.max(0, Date.parse(retry) - Date.now()) : NaN;
  const delay = Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
  const code = response.status === 429 ? 'rate_limited' : response.status === 403 ? 'eligibility' : response.status === 401 ? 'authentication' : 'provider_error';
  const detail = /^[a-zA-Z0-9_.-]{1,80}$/.test(type) ? ` (${type})` : '';
  return new ModelError(code, `Zen returned HTTP ${response.status}${detail}.`, response.status >= 500 || response.status === 429, delay);
}

/** Native Responses transport. It proposes validated tools; Ada alone executes them. */
export class Zen {
  constructor(private readonly transport: typeof fetch = fetch, private readonly accountingDrainMs = 1500,
    private readonly responseHeadersTimeoutMs: number = modelConnectionPolicy.responseHeadersTimeoutMs) {}
  async *chat(request: Request, key: string, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    const input = zenInput(request);
    const validators = new Map((request.tools ?? []).map(tool => [tool.function.name, new Ajv({ strict: false, allErrors: true }).compile(tool.function.parameters)]));
    signal.throwIfAborted();
    const response = await modelResponse(this.transport, 'https://opencode.ai/zen/v1/responses', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'Ada/0.1', 'x-opencode-client': 'ada', 'x-opencode-request': request.attemptId, 'x-opencode-session': request.sessionId },
      body: JSON.stringify({ model: request.model, stream: true, store: false, input,
        ...(request.generation ? { max_output_tokens: request.generation.maxOutputTokens } : {}),
        ...(request.tools?.length ? { tools: request.tools.map(tool => ({ type: 'function', ...tool.function })) } : {}) }),
    }, signal, this.responseHeadersTimeoutMs).catch(error => {
      if (signal.aborted || error instanceof ModelError) throw error;
      throw new ModelError('connection_lost', 'Zen could not connect. Ada will retry.', true);
    });
    if (!response.ok) throw await httpError(response);
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) { await response.body?.cancel(); throw invalid('Zen did not return an event stream.'); }
    let id: string | undefined, streamed = '', terminal: Item | undefined, terminalType = '', cost: string | undefined, invalidAccounting = false;
    const items = new Map<number, StreamedItem>();
    let validated: ReturnType<typeof completedOutput> | undefined;
    const drain = new AbortController(), combined = AbortSignal.any([signal, drain.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      for await (const data of readSse(response.body, combined)) {
        let frame: Item;
        try { frame = object(JSON.parse(data)); } catch { throw invalid('Zen returned an invalid event.'); }
        const kind = frame.type;
        if (kind === 'error' || kind === 'response.failed') throw new ModelError('provider_error', 'Zen interrupted this response. Partial output is retained.', true);
        if (kind === 'ping') {
          if (!terminal) throw invalid('Zen returned accounting before completion.');
          if (typeof frame.cost !== 'string' || !/^\d+(?:\.\d+)?$/.test(frame.cost) || number(frame.cost) === null || cost !== undefined && cost !== frame.cost) invalidAccounting = true;
          else cost = frame.cost;
          // Persist observed charges even if cancellation or invalid tools prevent completion.
          yield { kind: 'usage', usage: invalidAccounting ? { ...unknownUsage(), accountingError: 'Zen returned conflicting or invalid cost accounting.' }
            : { ...unknownUsage(), cost: Number(cost), costDecimal: cost, accounting: 'observed' } };
          continue;
        }
        if (kind === 'response.created' || kind === 'response.in_progress' || kind === 'response.completed' || kind === 'response.incomplete') {
          const value = object(frame.response);
          if (typeof value.id !== 'string' || !value.id || id && id !== value.id) throw invalid('Zen changed response identity.');
          if (!id) { id = value.id; yield { kind: 'identity', id }; }
          if (kind === 'response.completed' || kind === 'response.incomplete') {
            if (terminal) {
              if (terminalType !== kind || JSON.stringify(terminal) !== JSON.stringify(value)) throw invalid('Zen returned conflicting completion events.');
              continue;
            }
            terminal = value; terminalType = kind;
            validated = completedOutput(value, kind, items, streamed);
            const suffix = validated.display.content.slice(streamed.length);
            streamed = validated.display.content;
            if (suffix) yield { kind: 'text', text: suffix };
            if (value.usage) yield { kind: 'usage', usage: usage(value.usage) };
            timer = setTimeout(() => drain.abort(), this.accountingDrainMs);
          } else if (terminal) throw invalid('Zen restarted a completed response.');
          continue;
        }
        if (terminal) throw invalid('Zen returned response data after completion.');
        if (kind === 'response.output_item.added' || kind === 'response.output_item.done') {
          const index = frame.output_index, item = outputItem(frame.item);
          if (!Number.isSafeInteger(index) || Number(index) < 0) throw invalid('Zen returned an invalid output index.');
          const current = items.get(Number(index));
          if (current?.done && kind === 'response.output_item.added') throw invalid('Zen reopened a completed output item.');
          if (current && (current.id !== item.id || current.type !== item.type || current.name !== item.name || current.callId !== item.call_id)) throw invalid('Zen changed output identity.');
          if ([...items.entries()].some(([other, value]) => other !== index && value.id === item.id)) throw invalid('Zen repeated output identity.');
          if (current?.done && JSON.stringify(current.done) !== JSON.stringify(item)) throw invalid('Zen changed a completed item.');
          if (kind.endsWith('.done') && current?.arguments && current.arguments !== item.arguments) throw invalid('Zen changed streamed tool arguments.');
          items.set(Number(index), { id: String(item.id), type: item.type, name: item.name, callId: item.call_id, arguments: current?.arguments ?? '', ...(kind.endsWith('.done') ? { done: item } : {}) });
          if (item.type === 'reasoning') yield { kind: 'progress', phase: 'reasoning' };
          if (item.type === 'function_call') yield { kind: 'progress', phase: 'tool-proposal' };
        } else if (kind === 'response.function_call_arguments.delta') {
          const item = items.get(Number(frame.output_index));
          if (!item || item.id !== frame.item_id || item.type !== 'function_call' || item.done) throw invalid('Zen sent arguments for an unknown or completed call.');
          item.arguments += text(frame.delta);
          yield { kind: 'progress', phase: 'tool-proposal' };
          if (item.arguments.length > 4_000_000) throw invalid('Tool arguments exceeded the transport limit.');
        } else if (kind === 'response.output_text.delta') {
          const item = items.get(Number(frame.output_index));
          if (!item || item.id !== frame.item_id || item.type !== 'message' || item.done) throw invalid('Zen sent text for an unknown or completed message.');
          const delta = text(frame.delta); streamed += delta;
          if (delta) yield { kind: 'text', text: delta };
        } else if (kind === 'response.reasoning_text.delta' || kind === 'response.reasoning_summary_text.delta') {
          const item = items.get(Number(frame.output_index));
          if (!item || item.id !== frame.item_id || item.type !== 'reasoning' || item.done) throw invalid('Zen sent thinking for an unknown or completed reasoning item.');
          const delta = text(frame.delta);
          if (delta) yield { kind: 'thinking', text: delta, thinkingKind: kind === 'response.reasoning_summary_text.delta' ? 'summary' : 'reasoning' };
        } else if (typeof kind !== 'string' || !/^response\.(?:content_part\.(?:added|done)|output_text\.done|function_call_arguments\.done|refusal\.(?:delta|done)|reasoning(?:_summary)?(?:_text|_part)?\.(?:added|delta|done))$/.test(kind)) {
          throw invalid('Zen returned an unsupported event.');
        }
      }
    } catch (error) {
      if (drain.signal.aborted && !signal.aborted && error === drain.signal.reason) { /* Accounting drain finished. */ }
      else if (signal.aborted || error instanceof ModelError) throw error;
      else throw new ModelError('connection_lost', 'Zen disconnected before the response completed. Ada will retry.', true);
    }
    finally { if (timer) clearTimeout(timer); }
    signal.throwIfAborted();
    if (!terminal || !id || !validated) throw new ModelError('incomplete_stream', 'Zen ended before completion. Partial output is retained.', true);
    const { output, display } = validated;
    const limited = terminalType === 'response.incomplete';
    const continuation = { role: 'assistant', content: display.content || null, ...(display.refusal ? { refusal: display.refusal } : {}), native: { connector: 'zen', model: request.model, output,
      ...((limited || display.refusal) && output.some(item => item.type === 'function_call') ? { replayable: false } : {}) } };
    const tools: Extract<ModelStreamEvent, { kind: 'result' }>['tools'] = [], callIds = new Set<string>();
    try {
      if (terminalType === 'response.completed' && !display.refusal) for (const item of output) if (item.type === 'function_call') {
        let args: Item;
        const tool = String(item.name).slice(0, 64);
        try { args = object(JSON.parse(String(item.arguments))); } catch { throw new ToolProposalError({ kind: 'json', tool, issues: [] }); }
        const validate = validators.get(String(item.name)), call = String(item.call_id);
        if (item.status !== 'completed' || callIds.has(call)) throw new ToolProposalError({ kind: 'identity', tool, issues: [] });
        if (!validate) throw new ToolProposalError({ kind: 'unknown_tool', tool, issues: reportedToolNameIssues(String(item.name)) });
        if (!validate(args)) throw new ToolProposalError({ kind: 'schema', tool,
          issues: toolSchemaIssues(validate.errors, validate.schema, args) });
        callIds.add(call); tools.push({ id: call, name: String(item.name), arguments: args });
      }
    } catch (error) {
      throw retainRejectedToolContinuation(error, continuation, output.filter(item => item.type === 'function_call').map(item => ({ id: String(item.call_id ?? ''), name: String(item.name ?? '') })));
    }
    const reason = limited ? String(object(terminal.incomplete_details ?? {}).reason ?? 'incomplete') : tools.length ? 'tool_calls' : 'stop';
    yield { kind: 'result', status: limited ? 'limited' : display.refusal ? 'refused' : 'complete', finishReason: limited ? 'length' : display.refusal ? 'content_filter' : reason, nativeFinishReason: reason, tools,
      continuation };
  }
}
