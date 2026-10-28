import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import instructions from '../../../../resources/prompts/codex-continuation.md';
import { launchCodex, CodexRpcError } from './client.ts';
import { requestedCodexModel } from './discovery.ts';
import { NativeCodexTurn } from './native-turn.ts';
import { codexInput } from './input.ts';
import { additionalTaskMessages, appendingConversationSources, codexContinuityKey, codexImageMessages, conversationSources, nativeObservedResult } from './continuity-key.ts';
import { codexTurnError } from './errors.ts';
import { ModelError, ToolProposalError } from '../models/json.ts';
import { progressStream } from '../models/progress-stream.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import type { CodexProposalRequest } from './proposal.ts';
import { assertCodexItemTypes } from './item-policy.ts';
import { CodexObservedResult } from './tool-result.ts';
import { NativeWebTurns } from './native-web-turns.ts';

type Live = { key: string; threadId: string; turn: NativeCodexTurn; cleanup(): Promise<unknown>; inUse: boolean; messages: Set<string>; images: Set<string>; compactionSequence: number; sources: ReturnType<typeof conversationSources> };

/** Native sessions are inference caches. Canonical Ada history remains the restart authority. */
export class LiveCodexProposals {
  private readonly sessions = new Map<string, Live>();
  private readonly web: NativeWebTurns;
  constructor(private readonly directory: string, private readonly launch = launchCodex,
    private readonly observedCapacity: (capacity: number, model: string) => void = () => {}) { this.web = new NativeWebTurns(directory, launch, observedCapacity); }
  async release(sessionId: string) {
    await this.web.release(sessionId);
    const live = this.sessions.get(sessionId);
    if (!live) return;
    this.sessions.delete(sessionId);
    try { await live.turn.close(); } finally { await live.cleanup(); }
  }
  async close() {
    const results = await Promise.allSettled([this.web.close(), ...[...this.sessions.keys()].map(id => this.release(id))]);
    const failed = results.find(result => result.status === 'rejected'); if (failed?.status === 'rejected') throw failed.reason;
  }
  async *chat(request: CodexProposalRequest, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    if (request.nativePublicWeb) { if (this.sessions.has(request.sessionId!)) await this.release(request.sessionId!); yield* this.web.chat(request, signal); return; }
    await this.web.release(request.sessionId!);
    signal.throwIfAborted();
    const id = request.sessionId!, model = request.model ?? requestedCodexModel, key = codexContinuityKey(request);
    let live = this.sessions.get(id);
    const images = codexImageMessages(request.messages), imageKeys = new Set(images.map(item => item.key));
    const changedImages = live && [...live.images].some(key => !imageKeys.has(key));
    const sources = conversationSources(request.messages);
    const appending = appendingConversationSources(request.messages);
    const changedSources = live && [...live.sources].some(([id, previous]) => {
      const current = sources.get(id);
      return current ? current.content !== previous.content || previous.reply !== undefined && current.reply !== previous.reply : !appending;
    });
    if (live?.inUse) throw new ModelError('codex_session_busy', 'This task already has active Codex inference.');
    if (live && (live.key !== key || changedSources || changedImages || !live.turn.pending.size || live.turn.publishedPending.some(call => nativeObservedResult(request.messages, call.proposal) === undefined))) {
      await this.release(id); live = undefined;
    }
    let bootstrapping: NativeCodexTurn | undefined;
    const close = () => { void (bootstrapping ? bootstrapping.close() : this.release(id)).catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    try {
      let input: Awaited<ReturnType<typeof codexInput>> | undefined;
      if (!live) {
        const cwd = join(this.directory, 'codex-workspace'); await mkdir(cwd, { recursive: true }); signal.throwIfAborted();
        input = await codexInput(request.messages.filter(message => message.role !== 'system'), cwd, request.toolChoice);
        let turn: NativeCodexTurn | undefined;
        try {
          signal.throwIfAborted();
          const client = await this.launch(cwd);
          if (signal.aborted) { await client.close(); signal.throwIfAborted(); }
          turn = bootstrapping = new NativeCodexTurn(client, model);
          const system = request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
          const started = await turn.start(cwd, `${instructions}\n${system}`, request.tools ?? []);
          live = { key, threadId: started.threadId, turn, cleanup: input.cleanup, inUse: false, messages: new Set(additionalTaskMessages(request).map(item => item.key)), images: imageKeys, compactionSequence: 0, sources }; this.sessions.set(id, live);
          bootstrapping = undefined; signal.throwIfAborted();
        } catch (error) { try { await turn?.close(); } finally { await input.cleanup(); } throw error; }
      }
      live.inUse = true;
      live.sources = appending ? new Map([...live.sources, ...sources]) : sources;
      yield { kind: 'identity', id: `codex:${live.threadId}` };
      const current = live;
      const boundary = yield* progressStream(report => {
        signal.throwIfAborted();
        current.turn.progress = report;
        if (input) current.turn.run(input.input, request.effort ?? 'medium');
        else {
          const extra = additionalTaskMessages(request).filter(item => !current.messages.has(item.key));
          const freshImages = images.filter(item => !current.images.has(item.key));
          for (const item of freshImages) current.images.add(item.key);
          for (const item of extra) current.messages.add(item.key);
          const compacted = current.turn.session.observation().compactionSequence > current.compactionSequence;
          let selectedSkillGuidance: unknown;
          if (compacted) for (const message of request.messages) if (message.role === 'user' && typeof message.content === 'string') {
            try { selectedSkillGuidance ??= JSON.parse(message.content).selectedSkillGuidance; } catch {}
          }
          current.compactionSequence = current.turn.session.observation().compactionSequence;
          for (const [index, call] of current.turn.publishedPending.entries()) {
            const value = nativeObservedResult(request.messages, call.proposal);
            let clock: unknown;
            const context = request.messages.at(-1);
            if (context?.role === 'user' && typeof context.content === 'string') try { clock = JSON.parse(context.content).clock; } catch {}
            const observed = (clock || extra.length || selectedSkillGuidance) && value && typeof value === 'object' && !Array.isArray(value) ? { ...value, adaContextUpdate: { clock, messages: extra.map(item => item.message), selectedSkillGuidance } } : value;
            current.turn.supply(call.proposal.id, freshImages.length && index === 0 ? new CodexObservedResult(observed, freshImages.map(item => item.message)) : observed);
          }
        }
        return current.turn.next();
      });
      signal.throwIfAborted();
      if (boundary.contextWindow) this.observedCapacity(boundary.contextWindow, model);
      yield { kind: 'usage', usage: { ...boundary.usage, cost: null, accounting: 'unknown', billing: 'subscription' } };
      if (boundary.completed && boundary.completed.status !== 'completed') throw codexTurnError(boundary.completed.errorCode);
      assertCodexItemTypes(boundary.itemTypes);
      if (!boundary.tools.length && (request.toolChoice === 'required' || current.turn.rejection)) {
        if (current.turn.rejection) throw new ToolProposalError(current.turn.rejection);
        throw new ModelError('codex_response', 'Codex did not return a valid native Ada tool proposal. No proposed action was executed.');
      }
      if (boundary.text) yield { kind: 'text', text: boundary.text };
      yield { kind: 'result', status: 'complete', finishReason: boundary.tools.length ? 'tool_calls' : 'stop', tools: boundary.tools,
        continuation: { role: 'assistant', content: boundary.text || null, ...(boundary.tools.length ? { tool_calls: boundary.tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } : {}) } };
      if (boundary.completed) await this.release(id);
    } catch (error) {
      await this.release(id);
      if (!signal.aborted && error instanceof CodexRpcError && error.code === -32602 && /input.*length|length.*input/i.test(error.detail ?? '')) throw new ModelError('input_limit', 'Codex rejected the request input length. Rebuild a smaller context from retained evidence.');
      if (!signal.aborted && error instanceof Error && /Codex disconnected/.test(error.message)) throw new ModelError('codex_disconnected', 'Codex disconnected before the response completed. Ada will retry.', true);
      throw error;
    } finally {
      signal.removeEventListener('abort', close);
      if (live) { live.inUse = false; live.turn.progress = () => undefined; }
    }
  }
}
