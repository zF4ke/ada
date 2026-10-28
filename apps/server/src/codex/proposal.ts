import { mkdir, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import instructions from '../../../../resources/prompts/codex-proposal.md';
import { launchCodex, CodexRpcError, type CodexClient } from './client.ts';
import { CodexSession } from './session.ts';
import { ModelError, ToolProposalError } from '../models/json.ts';
import { codexTurnError } from './errors.ts';
import { requestedCodexModel } from './discovery.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { CodexEffort, ToolFailure } from '../../../../packages/protocol/src/models.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import { progressStream, type ModelProgressReport } from '../models/progress-stream.ts';
import { LiveCodexProposals } from './live-proposal.ts';
import { codexInput } from './input.ts';
import { assertCodexItemTypes } from './item-policy.ts';

export type CodexProposalRequest = { model?: string; effort?: CodexEffort; sessionId?: string; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required'; nativePublicWeb?: import('../../../../packages/protocol/src/models.ts').NativePublicWebGrant; authorizeNativeWeb?: () => Promise<void> };
type Request = CodexProposalRequest;

/** Codex only proposes. Ada's existing admission and execution journal owns every effect. */
export class CodexProposals {
  private readonly live: LiveCodexProposals;
  constructor(private readonly directory: string, private readonly launch: (cwd: string) => Promise<CodexClient> = launchCodex,
    private readonly observedCapacity: (capacity: number, model: string) => void = () => {}) { this.live = new LiveCodexProposals(directory, launch, observedCapacity); }
  release(sessionId: string) { return this.live.release(sessionId); }
  close() { return this.live.close(); }
  /** Called once before scheduling, after process ownership has excluded a surviving coordinator. */
  async recoverImages() {
    const folder = join(this.directory, 'codex-workspace');
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const entry of entries) if (entry.isFile() && (/^image-[a-f0-9-]{36}\.(png|jpeg|webp|gif)$/.test(entry.name) || /^model-tools-[a-f0-9-]{36}\.json$/.test(entry.name))) await unlink(join(folder, entry.name));
  }
  async *chat(request: Request, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    signal.throwIfAborted();
    if (request.toolChoice === 'required' && !request.tools?.length) throw new ModelError('unsupported_input', 'A required native tool request must offer at least one tool.');
    if (request.sessionId) { yield* this.live.chat(request, signal); return; }
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    const model = request.model ?? requestedCodexModel;
    let reportProgress: ModelProgressReport = () => undefined;
    let rejection: ToolFailure | undefined;
    const client = await this.launch(cwd), session = new CodexSession(client, model, (phase, thinking) => reportProgress(phase, thinking), failure => { rejection = failure; });
    const close = () => { void session.close().catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    const proposals = new Map<string, { id: string; name: string; arguments: Record<string, unknown> }>();
    let input: Awaited<ReturnType<typeof codexInput>> | undefined;
    try {
      signal.throwIfAborted();
      const started = await session.start(cwd, instructions, request.tools ?? [], async (name, args, identity) => {
        signal.throwIfAborted();
        proposals.set(identity.callId, { id: identity.callId, name, arguments: structuredClone(args) });
        return { recorded: true, executed: false, turnComplete: true, instruction: 'End this turn now. Ada will execute this proposal separately and supply the result in a new request.' };
      }, true);
      yield { kind: 'identity', id: `codex:${started.threadId}` };
      signal.throwIfAborted();
      input = await codexInput(request.messages, cwd, request.toolChoice);
      signal.throwIfAborted();
      const turn = yield* progressStream(report => { reportProgress = report; return session.run(input!.input, request.effort ?? 'medium')
        .catch(error => {
          if (!signal.aborted && error instanceof CodexRpcError && error.code === -32602 && /input.*length|length.*input/i.test(error.detail ?? ''))
            throw new ModelError('input_limit', 'Codex rejected the request input length. Rebuild a smaller context from retained evidence.');
          if (!signal.aborted && error instanceof Error && /Codex disconnected/.test(error.message)) throw new ModelError('codex_disconnected', 'Codex disconnected before the response completed. Ada will retry.', true);
          throw error;
        }); });
      if (turn.contextWindow) this.observedCapacity(turn.contextWindow, model);
      yield { kind: 'usage', usage: { inputTokens: turn.usage.inputTokens, outputTokens: turn.usage.outputTokens, cost: null, accounting: 'unknown', billing: 'subscription' } };
      signal.throwIfAborted();
      if (turn.status !== 'completed') throw codexTurnError(turn.errorCode);
      assertCodexItemTypes(turn.itemTypes);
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
      try { await session.close(); } finally { await input?.cleanup(); }
    }
  }
}
