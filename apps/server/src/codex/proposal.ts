import { mkdir, writeFile, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import instructions from '../../../../resources/prompts/codex-proposal.md';
import { launchCodex, CodexRpcError, type CodexClient } from './client.ts';
import { CodexSession, type CodexInput } from './session.ts';
import { ModelError, ToolProposalError } from '../models/json.ts';
import { codexTurnError } from './errors.ts';
import { requestedCodexModel } from './discovery.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { CodexEffort, ToolFailure } from '../../../../packages/protocol/src/models.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import { progressStream, type ModelProgressReport } from '../models/progress-stream.ts';

type Request = { model?: string; effort?: CodexEffort; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' };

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
    if (request.toolChoice === 'required' && !request.tools?.length) throw new ModelError('unsupported_input', 'A required native tool request must offer at least one tool.');
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    const model = request.model ?? requestedCodexModel;
    let reportProgress: ModelProgressReport = () => undefined;
    let rejection: ToolFailure | undefined;
    const client = await this.launch(cwd), session = new CodexSession(client, model, (phase, thinking) => reportProgress(phase, thinking), failure => { rejection = failure; });
    const close = () => { void session.close().catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    const proposals = new Map<string, { id: string; name: string; arguments: Record<string, unknown> }>();
    const images: CodexInput[] = [], temporary: string[] = [];
    try {
      signal.throwIfAborted();
      const started = await session.start(cwd, instructions, request.tools ?? [], async (name, args, identity) => {
        signal.throwIfAborted();
        proposals.set(identity.callId, { id: identity.callId, name, arguments: structuredClone(args) });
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
      const turn = yield* progressStream(report => { reportProgress = report; return session.run([{ type: 'text', text: JSON.stringify({ ...(request.toolChoice ? { toolChoice: request.toolChoice } : {}), messages }) }, ...images], request.effort ?? 'medium')
        .catch(error => {
          if (!signal.aborted && error instanceof CodexRpcError && error.code === -32602 && /input.*length|length.*input/i.test(error.detail ?? ''))
            throw new ModelError('input_limit', 'Codex rejected the request input length. Rebuild a smaller context from retained evidence.');
          if (!signal.aborted && error instanceof Error && /Codex disconnected/.test(error.message)) throw new ModelError('codex_disconnected', 'Codex disconnected before the response completed. Ada will retry.', true);
          throw error;
        }); });
      if (turn.contextWindow) this.observedCapacity(turn.contextWindow, model);
      yield { kind: 'usage', usage: { inputTokens: turn.usage.inputTokens, outputTokens: turn.usage.outputTokens, cost: null, accounting: 'unknown', billing: 'subscription' } };
      signal.throwIfAborted();
      const allowed = new Set(['userMessage', 'agentMessage', 'reasoning', 'dynamicToolCall', 'contextCompaction']);
      if (turn.status !== 'completed') throw codexTurnError(turn.errorCode);
      if (turn.itemTypes.some(type => !allowed.has(type))) throw new ModelError('codex_boundary', 'Codex used an unsupported item. No proposed action was executed.');
      const tools = [...proposals.values()];
      if (!tools.length && (request.toolChoice === 'required' || rejection)) {
        if (rejection) throw new ToolProposalError(rejection);
        throw new ModelError('codex_response', 'Codex did not return a valid native Ada tool proposal. No proposed action was executed.');
      }
      const text = tools.length ? '' : turn.text;
      if (text) yield { kind: 'text', text };
      yield { kind: 'result', status: 'complete', finishReason: tools.length ? 'tool_calls' : 'stop', tools,
        continuation: { role: 'assistant', content: text || (tools.length ? null : ''), ...(tools.length ? { tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } : {}) } };
    } finally {
      signal.removeEventListener('abort', close);
      try { await session.close(); } finally { await Promise.all(temporary.map(path => unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; }))); }
    }
  }
}
