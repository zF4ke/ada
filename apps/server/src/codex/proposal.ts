import Ajv from 'ajv';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import instructions from '../../../../resources/prompts/codex-proposal.md';
import { launchCodex, type CodexClient } from './client.ts';
import { CodexSession } from './session.ts';
import { ModelError } from '../models/json.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { ModelStreamEvent } from '../models/stream.ts';

type Request = { messages: ChatMessage[]; tools?: ToolSchema[] };
type Response = { text: string; actions: { name: string; arguments: Record<string, unknown> }[] };

/** Codex only proposes. Ada's existing admission and execution journal owns every effect. */
export class CodexProposals {
  constructor(private readonly directory: string, private readonly launch: (cwd: string) => Promise<CodexClient> = launchCodex,
    private readonly observedCapacity: (capacity: number) => void = () => {}) {}
  async *chat(request: Request, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    signal.throwIfAborted();
    if (request.messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url'))) {
      throw new ModelError('unsupported_input', 'Use an enabled vision route for image inspection.');
    }
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    const client = await this.launch(cwd), session = new CodexSession(client);
    const close = () => { void session.close().catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    let response: Response | undefined, invalid = false;
    const validators = new Map((request.tools ?? []).map(tool => [tool.function.name, new Ajv({ strict: false }).compile(tool.function.parameters)]));
    const bridge: ToolSchema = { type: 'function', function: { name: 'ada_response', description: 'Return the next assistant response and proposed Ada actions. This does not execute them.', parameters: {
      type: 'object', properties: { text: { type: 'string' }, actions: { type: 'array', items: { type: 'object', properties: {
        name: { type: 'string' }, arguments: { type: 'object' },
      }, required: ['name', 'arguments'], additionalProperties: false } } }, required: ['text', 'actions'], additionalProperties: false,
    } } };
    try {
      signal.throwIfAborted();
      const started = await session.start(cwd, instructions, [bridge], async (_name, args) => {
        signal.throwIfAborted();
        const candidate = args as Response;
        if (response || candidate.actions.some(action => !validators.get(action.name)?.(action.arguments))) {
          invalid = true; throw new Error('Invalid or repeated response.');
        }
        response = structuredClone(candidate);
        return { recorded: true, executed: false };
      }, true);
      yield { kind: 'identity', id: `codex:${started.threadId}` };
      signal.throwIfAborted();
      // Opaque provider reasoning is never translated into ordinary messages.
      const messages = request.messages.map(({ role, content, tool_calls, tool_call_id, refusal }) => ({ role, content, ...(tool_calls ? { tool_calls } : {}), ...(tool_call_id ? { tool_call_id } : {}), ...(refusal ? { refusal } : {}) }));
      const turn = await session.run(JSON.stringify({ messages, tools: request.tools ?? [] }));
      if (turn.contextWindow) this.observedCapacity(turn.contextWindow);
      yield { kind: 'usage', usage: { inputTokens: turn.usage.inputTokens, outputTokens: turn.usage.outputTokens, cost: null, accounting: 'unknown', billing: 'subscription' } };
      signal.throwIfAborted();
      const allowed = new Set(['userMessage', 'agentMessage', 'reasoning', 'dynamicToolCall', 'contextCompaction']);
      if (turn.status !== 'completed' || invalid || !response || turn.itemTypes.some(type => !allowed.has(type))) {
        throw new ModelError('codex_response', 'Codex did not return a valid Ada response. No proposed action was executed.');
      }
      const result = response as Response;
      const tools = result.actions.map(action => ({ id: randomUUID(), ...action }));
      if (result.text) yield { kind: 'text', text: result.text };
      yield { kind: 'result', status: 'complete', finishReason: tools.length ? 'tool_calls' : 'stop', tools,
        continuation: { role: 'assistant', content: result.text || (tools.length ? null : ''), ...(tools.length ? { tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } : {}) } };
    } finally {
      signal.removeEventListener('abort', close);
      await session.close();
    }
  }
}
