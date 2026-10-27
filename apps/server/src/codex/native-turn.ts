import type { ModelProgressReport } from '../models/progress-stream.ts';
import type { ModelStreamEvent } from '../models/stream.ts';
import { CodexSession, type CodexInput, type CodexTurn } from './session.ts';
import { CodexClient } from './client.ts';
import type { ToolSchema } from '../models/request.ts';
import type { CodexEffort, ToolFailure } from '../../../../packages/protocol/src/models.ts';

type Proposal = Extract<ModelStreamEvent, { kind: 'result' }>['tools'][number];
type Pending = { proposal: Proposal; published: boolean; resolve(value: unknown): void };

/** Pause native inference at each tool boundary until Ada supplies an observed result. */
export class NativeCodexTurn {
  readonly session: CodexSession;
  readonly pending = new Map<string, Pending>();
  progress: ModelProgressReport = () => undefined;
  rejection?: ToolFailure;
  private proposals: Proposal[] = [];
  private completed?: CodexTurn;
  private failure?: unknown;
  private wake?: () => void;
  private running?: Promise<void>;
  private text = '';
  private accounted: CodexTurn['usage'] = { inputTokens: null, outputTokens: null, totalTokens: null, billing: 'subscription', cost: null };
  get publishedPending() { return [...this.pending.values()].filter(call => call.published); }
  constructor(client: CodexClient, model: string) {
    this.session = new CodexSession(client, model, (phase, thinking) => this.progress(phase, thinking), failure => { this.rejection = failure; });
  }
  start(cwd: string, instructions: string, tools: ToolSchema[]) {
    return this.session.start(cwd, instructions, tools, async (name, args, identity) => {
      const proposal = { id: identity.callId, name, arguments: structuredClone(args) };
      const result = new Promise<unknown>(resolve => { this.pending.set(proposal.id, { proposal, published: false, resolve }); });
      this.proposals.push(proposal); this.wake?.();
      return result;
    }, true, true);
  }
  run(input: CodexInput[], effort: CodexEffort) {
    this.running = this.session.run(input, effort).then(result => { this.completed = result; }, error => { this.failure = error; }).finally(() => this.wake?.());
  }
  async next() {
    while (!this.proposals.length && !this.completed && !this.failure) await new Promise<void>(resolve => { this.wake = resolve; });
    this.wake = undefined;
    if (this.failure) throw this.failure;
    const observation = this.session.observation(), text = observation.text.startsWith(this.text) ? observation.text.slice(this.text.length) : observation.text;
    this.text = observation.text;
    const delta = (key: 'inputTokens' | 'outputTokens' | 'totalTokens') => {
      const current = observation.usage[key], previous = this.accounted[key];
      return current === null ? null : previous === null ? current : Math.max(0, current - previous);
    };
    const usage = { ...observation.usage, inputTokens: delta('inputTokens'), outputTokens: delta('outputTokens'), totalTokens: delta('totalTokens') };
    this.accounted = observation.usage;
    const tools = this.proposals.splice(0);
    for (const tool of tools) this.pending.get(tool.id)!.published = true;
    return { tools, text, usage, contextWindow: observation.contextWindow, itemTypes: observation.itemTypes, completed: this.completed };
  }
  supply(callId: string, value: unknown) {
    const call = this.pending.get(callId);
    if (!call?.published) throw new Error('No published native tool result is pending for this call.');
    this.pending.delete(callId); call.resolve(value);
  }
  async close() {
    const closing = this.session.close();
    this.failure = new Error('The native Codex session closed.'); this.wake?.();
    for (const call of this.pending.values()) call.resolve({ error: 'The task session closed. Reconcile canonical observations before continuing.' });
    this.pending.clear();
    await closing; await this.running;
  }
}
