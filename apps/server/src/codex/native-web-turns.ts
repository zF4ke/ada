import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import instructions from '../../../../resources/prompts/codex-native-web.md';
import { launchCodex, CodexRpcError, type CodexClient } from './client.ts';
import { CodexSession } from './session.ts';
import { codexInput } from './input.ts';
import { codexContinuityKey } from './continuity-key.ts';
import type { CodexProposalRequest } from './proposal.ts';
import { discoverCodex } from './discovery.ts';
import { codexTurnError } from './errors.ts';
import { ModelError } from '../models/json.ts';
import { progressStream, type ModelProgressReport } from '../models/progress-stream.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import type { NativePublicWebEvidence } from '../../../../packages/protocol/src/models.ts';
import { NativeWebReleaseError, assertNativeInstructionSources, closeNativeWeb, nativeWebBinding, nativeWebDigest, validateNativeWebGrant } from './native-web.ts';

type Proposal = Extract<ModelStreamEvent, { kind: 'result' }>['tools'][number];
type Live = { key: string; client: CodexClient; session: CodexSession; binding: NativePublicWebEvidence['binding']; inUse: boolean; releaseUncertain?: boolean; signal: AbortSignal; proposals: Map<string, Proposal>;
  report: ModelProgressReport; changed(): void; messages: Set<string> };

/** One admitted native turn, followed by Ada's ordinary proposal admission. */
export class NativeWebTurns {
  private readonly sessions = new Map<string, Live>();
  constructor(private readonly directory: string, private readonly launch = launchCodex,
    private readonly observedCapacity: (capacity: number, model: string) => void = () => {}, private readonly deadline: () => AbortSignal = () => AbortSignal.timeout(180_000)) {}
  async release(id: string) {
    const live = this.sessions.get(id); if (!live) return;
    try { await closeNativeWeb(live.client); this.sessions.delete(id); } catch (error) { live.releaseUncertain = true; throw error; }
  }
  async close() {
    const results = await Promise.allSettled([...this.sessions.keys()].map(id => this.release(id)));
    const failed = results.find(result => result.status === 'rejected'); if (failed?.status === 'rejected') throw failed.reason;
  }
  async *chat(request: CodexProposalRequest, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    signal = AbortSignal.any([signal, this.deadline()]);
    const grant = validateNativeWebGrant(request.nativePublicWeb), id = request.sessionId!, model = request.model!, effort = request.effort ?? 'medium';
    if (id !== grant.taskId) throw new ModelError('codex_boundary', 'The native web grant belongs to different work.');
    const key = nativeWebDigest({ continuity: codexContinuityKey(request), activationId: grant.activationId });
    let live = this.sessions.get(id), bootstrapping: CodexClient | undefined;
    if (live?.releaseUncertain) throw new NativeWebReleaseError(live.client.releaseAttemptId);
    if (live?.inUse) throw new ModelError('codex_session_busy', 'This task already has active Codex inference.');
    if (live && live.key !== key) { await this.release(id); live = undefined; }
    let closing: Promise<void> | undefined;
    const close = () => closing ??= bootstrapping ? closeNativeWeb(bootstrapping) : this.release(id);
    const abort = () => { void close().catch(() => {}); };
    signal.addEventListener('abort', abort, { once: true });
    let input: Awaited<ReturnType<typeof codexInput>> | undefined;
    try {
      signal.throwIfAborted(); await request.authorizeNativeWeb?.();
      const cwd = join(this.directory, 'codex-workspace'); await mkdir(cwd, { recursive: true });
      if (!live) {
        const client = bootstrapping = await this.launch(cwd, signal); signal.throwIfAborted();
        const binding = await nativeWebBinding(client, model, effort);
        const proposals = new Map<string, Proposal>();
        const next: Live = { key, client, binding, signal, proposals, inUse: false, report: () => {}, changed: () => {}, messages: new Set(), session: undefined! };
        next.session = new CodexSession(client, model, (phase, thinking) => next.report(phase, thinking), undefined, true, () => next.changed());
        const system = request.messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
        const started = await next.session.start(cwd, `${instructions}\n${system}`, request.tools ?? [], async (name, args, identity) => {
          next.signal.throwIfAborted();
          proposals.set(identity.callId, { id: identity.callId, name, arguments: structuredClone(args) });
          return { recorded: true, executed: false, instruction: 'End this turn. Ada will execute this proposal and supply its actual result in the next turn.' };
        }, true, false);
        assertNativeInstructionSources(started.instructionSources);
        live = next; this.sessions.set(id, live); bootstrapping = undefined;
      }
      const current = live; current.inUse = true; current.signal = signal;
      const discovery = await discoverCodex(current.client, model);
      if (!discovery.listed || discovery.account !== 'chatgpt' || discovery.quota.ordinaryUsageAllowed === false) throw codexTurnError('usageLimitExceeded');
      if (nativeWebDigest(await nativeWebBinding(current.client, model, effort)) !== nativeWebDigest(current.binding)) throw new ModelError('route_changed', 'The native web account or catalog changed.');
      current.proposals.clear();
      const messages = request.messages.filter(message => message.role !== 'system' && !current.messages.has(nativeWebDigest(message)));
      input = await codexInput([...messages, { role: 'user', content: JSON.stringify({ admittedNativePublicWeb: grant }) }], cwd, request.toolChoice);
      signal.throwIfAborted(); await request.authorizeNativeWeb?.();
      let evidence: NativePublicWebEvidence = { grant, binding: current.binding, observations: [], derived: true, originalBodies: false, turnCompleted: false };
      yield { kind: 'identity', id: `codex:${id}` };
      const turn = yield* progressStream((report, observe) => {
        current.report = report;
        current.changed = () => { evidence = { ...evidence, observations: current.session.nativeWebItems.snapshot() }; observe({ kind: 'native-public-web', evidence }); };
        return new Promise<Awaited<ReturnType<CodexSession['run']>>>((resolve, reject) => {
          const abort = () => reject(signal.reason ?? new Error('Stopped.'));
          signal.addEventListener('abort', abort, { once: true });
          current.session.run(input!.input, effort).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
          if (signal.aborted) abort();
        });
      });
      signal.throwIfAborted(); current.session.assertNativeWebCompleted();
      if (turn.contextWindow) this.observedCapacity(turn.contextWindow, model);
      yield { kind: 'usage', usage: { ...turn.usage, accounting: 'unknown', billing: 'subscription', cost: null } };
      if (turn.status !== 'completed') throw codexTurnError(turn.errorCode);
      const after = await discoverCodex(current.client, model);
      if (!after.listed || after.account !== 'chatgpt' || nativeWebDigest(await nativeWebBinding(current.client, model, effort)) !== nativeWebDigest(current.binding)) throw new ModelError('route_changed', 'The native web route changed before publication.');
      await request.authorizeNativeWeb?.(); signal.throwIfAborted(); current.session.assertNativeWebCompleted();
      evidence = { ...evidence, observations: current.session.nativeWebItems.snapshot(), turnCompleted: true };
      yield { kind: 'native-public-web', evidence };
      const tools = [...current.proposals.values()];
      if (!tools.length && request.toolChoice === 'required') throw new ModelError('codex_response', 'Codex did not return an Ada proposal.');
      for (const message of messages) current.messages.add(nativeWebDigest(message));
      if (turn.text) yield { kind: 'text', text: turn.text };
      yield { kind: 'result', status: 'complete', finishReason: tools.length ? 'tool_calls' : 'stop', tools,
        continuation: { role: 'assistant', content: turn.text || null, ...(tools.length ? { tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } : {}) } };
    } catch (error) {
      if (live) yield { kind: 'usage', usage: { ...live.session.observation().usage, accounting: 'unknown', billing: 'subscription', cost: null } };
      await close();
      if (!signal.aborted && error instanceof CodexRpcError && error.code === -32602 && /input.*length|length.*input/i.test(error.detail ?? '')) throw new ModelError('input_limit', 'Codex rejected the request input length. Rebuild a smaller context from retained evidence.');
      if (!signal.aborted && error instanceof Error && /Codex disconnected/.test(error.message)) throw new ModelError('codex_disconnected', 'Codex disconnected before the response completed. Ada will retry.', true);
      throw error;
    }
    finally { signal.removeEventListener('abort', abort); if (live) { live.inUse = false; live.changed = () => {}; live.report = () => {}; } await input?.cleanup(); }
  }
}
