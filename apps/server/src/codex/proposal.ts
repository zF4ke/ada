import Ajv from 'ajv';
import { mkdir, writeFile, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import instructions from '../../../../resources/prompts/codex-proposal.md';
import { launchCodex, CodexRpcError, type CodexClient } from './client.ts';
import { CodexSession, CodexToolRejection, type CodexInput } from './session.ts';
import { ModelError, ToolProposalError } from '../models/json.ts';
import { codexTurnError } from './errors.ts';
import { requestedCodexModel } from './discovery.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { CodexEffort, ToolFailure } from '../../../../packages/protocol/src/models.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import { progressStream } from '../models/progress-stream.ts';

type Request = { model?: string; effort?: CodexEffort; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' };
type Response = { text: string; actions: { name: string; arguments: Record<string, unknown> }[] };

/** Codex only proposes. Ada's existing admission and execution journal owns every effect. */
export class CodexProposals {
  constructor(private readonly directory: string, private readonly launch: (cwd: string) => Promise<CodexClient> = launchCodex,
    private readonly observedCapacity: (capacity: number, model: string) => void = () => {}) {}
  /** Called once before scheduling, after process ownership has excluded a surviving coordinator. */
  async recoverImages() {
    const folder = join(this.directory, 'codex-workspace');
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const entry of entries) if (entry.isFile() && /^image-[a-f0-9-]{36}\.(png|jpeg|webp|gif)$/.test(entry.name)) await unlink(join(folder, entry.name));
  }
  async *chat(request: Request, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    signal.throwIfAborted();
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    const model = request.model ?? requestedCodexModel;
    let reportProgress: (phase: 'reasoning' | 'responding' | 'tool-proposal') => void = () => undefined;
    const client = await this.launch(cwd), session = new CodexSession(client, model, phase => { if (phase !== 'waiting') reportProgress(phase); });
    const close = () => { void session.close().catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    let response: Response | undefined;
    let rejection: ToolFailure | undefined;
    const images: CodexInput[] = [], temporary: string[] = [];
    const validators = new Map((request.tools ?? []).map(tool => [tool.function.name, new Ajv({ strict: false }).compile(tool.function.parameters)]));
    const bridge: ToolSchema = { type: 'function', function: { name: 'ada_response', description: 'Return the next assistant response and proposed Ada actions. This does not execute them.', parameters: {
      type: 'object', properties: { text: { type: 'string' }, actions: { type: 'array', ...(request.toolChoice === 'required' ? { minItems: 1 } : {}), items: { type: 'object', properties: {
        name: { type: 'string' }, arguments: { type: 'object' },
      }, required: ['name', 'arguments'], additionalProperties: false } } }, required: ['text', 'actions'], additionalProperties: false,
    } } };
    try {
      signal.throwIfAborted();
      const started = await session.start(cwd, instructions, [bridge], async (_name, args) => {
        signal.throwIfAborted();
        const candidate = args as Response;
        if (response) return { recorded: true, additionalProposalIgnored: true, turnComplete: true, instruction: 'The first valid response is already saved. End this turn now. Ada will execute it separately.' };
        if (request.toolChoice === 'required' && !candidate.actions.length) throw new CodexToolRejection('No actions were recorded. Include at least one of the supplied Ada tools, then call ada_response again.');
        for (const action of candidate.actions) {
          const validate = validators.get(action.name);
          if (!validate) {
            rejection = { kind: 'unknown_tool', tool: action.name.slice(0, 64), issues: [] };
            throw new CodexToolRejection('No actions were recorded. Use a tool name from the supplied Ada tools.');
          }
          if (!validate(action.arguments)) {
            rejection = { kind: 'schema', tool: action.name, issues: (validate.errors ?? []).slice(0, 16).map(error => ({ path: error.instancePath.slice(0, 512), schema: error.schemaPath.slice(0, 512), keyword: error.keyword, message: (error.message ?? 'Schema mismatch.').slice(0, 512) })) };
            throw new CodexToolRejection(`No actions were recorded. Correct ${action.name} and call ada_response again. Validation: ${JSON.stringify(rejection.issues)}`);
          }
        }
        response = structuredClone(candidate);
        return { recorded: true, executed: false, turnComplete: true, instruction: 'End this turn now. Ada will execute this proposal separately and supply the result in a new request.' };
      }, true);
      yield { kind: 'identity', id: `codex:${started.threadId}` };
      signal.throwIfAborted();
      // Opaque provider reasoning is never translated into ordinary messages.
      let imageIndex = 0;
      const messages: Record<string, unknown>[] = [];
      for (const [messageIndex, message] of request.messages.entries()) {
        const { role, content, tool_calls, tool_call_id, refusal } = message;
        const parts = [];
        if (Array.isArray(content)) for (const part of content) {
          if (part.type === 'text') { parts.push(part); continue; }
          const image = part.image_url, label = `Ada image ${++imageIndex}, message ${messageIndex}`;
          images.push({ type: 'text', text: label });
          if (image.url.startsWith('data:')) {
            const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.url);
            if (!match) throw new ModelError('unsupported_input', 'The image data is invalid.');
            const bytes = Buffer.from(match[2]!, 'base64');
            if (bytes.length > 20_000_000) throw new ModelError('unsupported_input', 'Use an image up to 20 MB.');
            const path = join(cwd, `image-${randomUUID()}.${match[1]}`); temporary.push(path);
            await writeFile(path, bytes, { flag: 'wx' });
            images.push({ type: 'localImage', path, ...(image.detail ? { detail: image.detail } : {}) });
          } else images.push({ type: 'image', url: image.url, ...(image.detail ? { detail: image.detail } : {}) });
          parts.push({ type: 'image', attachment: label });
        }
        messages.push({ role, content: Array.isArray(content) ? parts : content, ...(tool_calls ? { tool_calls } : {}), ...(tool_call_id ? { tool_call_id } : {}), ...(refusal ? { refusal } : {}) });
      }
      signal.throwIfAborted();
      // Stable definitions precede history and clock-bearing data so they share a cacheable prefix.
      const turn = yield* progressStream(report => { reportProgress = report; return session.run([{ type: 'text', text: JSON.stringify({ tools: request.tools ?? [], ...(request.toolChoice ? { toolChoice: request.toolChoice } : {}), messages }) }, ...images], request.effort ?? 'medium')
        .catch(error => {
          if (!signal.aborted && error instanceof CodexRpcError && error.code === -32602 && /input.*length|length.*input/i.test(error.detail ?? ''))
            throw new ModelError('codex_input_limit', 'Codex rejected the request input length. Rebuild a smaller context from retained evidence.', true);
          if (!signal.aborted && error instanceof Error && /Codex disconnected/.test(error.message)) throw new ModelError('codex_disconnected', 'Codex disconnected before the response completed. Ada will retry.', true);
          throw error;
        }); });
      if (turn.contextWindow) this.observedCapacity(turn.contextWindow, model);
      yield { kind: 'usage', usage: { inputTokens: turn.usage.inputTokens, outputTokens: turn.usage.outputTokens, cost: null, accounting: 'unknown', billing: 'subscription' } };
      signal.throwIfAborted();
      const allowed = new Set(['userMessage', 'agentMessage', 'reasoning', 'dynamicToolCall', 'contextCompaction']);
      if (turn.status !== 'completed') throw codexTurnError(turn.errorCode);
      if (turn.itemTypes.some(type => !allowed.has(type))) throw new ModelError('codex_boundary', 'Codex used an unsupported item. No proposed action was executed.');
      if (!response) {
        if (rejection) throw new ToolProposalError(rejection);
        throw new ModelError('codex_response', 'Codex did not return a valid Ada response. No proposed action was executed.');
      }
      const result = response as Response;
      const tools = result.actions.map(action => ({ id: randomUUID(), ...action }));
      if (result.text) yield { kind: 'text', text: result.text };
      yield { kind: 'result', status: 'complete', finishReason: tools.length ? 'tool_calls' : 'stop', tools,
        continuation: { role: 'assistant', content: result.text || (tools.length ? null : ''), ...(tools.length ? { tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } : {}) } };
    } finally {
      signal.removeEventListener('abort', close);
      try { await session.close(); } finally { await Promise.all(temporary.map(path => unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; }))); }
    }
  }
}
