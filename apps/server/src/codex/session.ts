import { CodexClient, record, type RpcObject } from './client.ts';
import { discoverCodex, requestedCodexModel } from './discovery.ts';
import type { CodexEffort, ToolFailure } from '../../../../packages/protocol/src/models.ts';
import type { ToolSchema } from '../models/request.ts';
import Ajv from 'ajv';
import { codexErrorCode, codexTurnError } from './errors.ts';
import type { ModelProgressReport } from '../models/progress-stream.ts';
import { CodexObservedResult } from './tool-result.ts';
import { toolSchemaIssues } from '../models/tool-schema-issues.ts';
import { NativeWebItems } from './native-web.ts';
export type CodexInput = { type: 'text'; text: string } | { type: 'image'; url: string; detail?: 'auto' | 'low' | 'high' } | { type: 'localImage'; path: string; detail?: 'auto' | 'low' | 'high' };

export const codexToolNamespace = 'ada';

// These are per-thread overrides; Ada never edits the owner's Codex settings.
export const minimalCodexConfig: RpcObject = {
  'features.shell_tool': false, 'features.unified_exec': false, 'features.shell_snapshot': false,
  'features.apps': false, 'features.plugins': false, 'features.remote_plugin': false,
  'features.hooks': false, 'features.multi_agent': false, 'features.multi_agent_v2': false,
  'features.memories': false, 'features.goals': false, 'features.computer_use': false,
  'features.browser_use': false, 'features.browser_use_external': false, 'features.in_app_browser': false,
  'features.image_generation': false, 'features.view_image': false, 'features.code_mode_host': false,
  'features.sleep_tool': false,
  'agents.enabled': false, 'tools.experimental_request_user_input.enabled': false, 'tools.update_plan.enabled': false,
  'features.code_mode': { enabled: false, direct_only_tool_namespaces: [codexToolNamespace] },
  'features.code_mode_only_strict_3p_tools': false,
  'features.skill_search': false, 'features.skill_mcp_dependency_install': false,
  'skills.include_instructions': false, 'web_search': 'disabled', 'project_doc_max_bytes': 0,
};
export type CodexTurn = {
  threadId: string; turnId: string; status: string; text: string;
  itemTypes: string[]; compacted: boolean; errorCode: string | null;
  contextWindow: number | null;
  usage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; billing: 'subscription'; cost: null };
};
type ToolHandler = (name: string, args: RpcObject, identity: { threadId: string; turnId: string; callId: string }) => Promise<unknown>;

/** Safe validation feedback for a proposal that has not executed any action. */
export class CodexToolRejection extends Error {}

/** Controlled Codex delegation, deliberately separate from Ada's direct model transport. */
export class CodexSession {
  private threadId?: string;
  private activeTurn?: string;
  private readonly completed = new Map<string, CodexTurn>();
  private readonly toolCalls = new Map<string, { fingerprint: string; result: Promise<unknown> }>();
  private readonly texts = new Map<string, string>();
  private readonly itemTypes = new Set<string>();
  private compacted = false;
  private compactionSequence = 0;
  private contextWindow: number | null = null;
  private totals: { inputTokens: number; outputTokens: number; totalTokens: number } | null = null;
  private baseline: typeof this.totals = null;
  private usage: CodexTurn['usage'] = { inputTokens: null, outputTokens: null, totalTokens: null, billing: 'subscription', cost: null };
  private waiter?: { resolve(value: CodexTurn): void; reject(error: Error): void };
  private closed = false;
  private disconnected = false;
  private closing?: Promise<void>;
  readonly nativeWebItems = new NativeWebItems();
  private boundaryFailure?: Error;
  private readonly onDisconnect = () => { this.disconnected = true; this.waiter?.reject(new Error('Codex disconnected; the turn needs reconciliation.')); };
  private readonly notification = (method: string, params: RpcObject) => {
    if (this.nativeWeb && (method === 'item/started' || method === 'item/completed')) {
      try {
        const item = record(params.item);
        if (item.type === 'webSearch') this.nativeWebItems.accept(method, params, this.threadId!, this.activeTurn!);
        else if (!['userMessage', 'agentMessage', 'reasoning', 'plan', 'dynamicToolCall', 'contextCompaction'].includes(String(item.type))) throw new Error('Unexpected native tool item.');
        this.webChanged?.();
      } catch { this.boundaryFailure = new Error('Codex used an unexpected native item or web observation.'); this.waiter?.reject(this.boundaryFailure); void this.client.close(); }
    }
    if (params.threadId !== this.threadId) return;
    if (method === 'turn/started' && this.activeTurn === 'starting') {
      const turn = record(params.turn); if (typeof turn.id === 'string') this.activeTurn = turn.id;
    }
    if (typeof params.turnId === 'string' && params.turnId !== this.activeTurn) return;
    if (method === 'thread/tokenUsage/updated') {
      const usage = record(params.tokenUsage), raw = record(usage.total);
      if (typeof usage.modelContextWindow === 'number' && Number.isSafeInteger(usage.modelContextWindow) && usage.modelContextWindow > 0) this.contextWindow = usage.modelContextWindow;
      const n = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
      if (n(raw.inputTokens) && n(raw.outputTokens) && n(raw.totalTokens)) {
        const totals = { inputTokens: raw.inputTokens as number, outputTokens: raw.outputTokens as number, totalTokens: raw.totalTokens as number };
        if (this.baseline && totals.inputTokens >= this.baseline.inputTokens && totals.outputTokens >= this.baseline.outputTokens && totals.totalTokens > this.baseline.totalTokens) {
          this.usage = { inputTokens: totals.inputTokens - this.baseline.inputTokens, outputTokens: totals.outputTokens - this.baseline.outputTokens,
            totalTokens: totals.totalTokens - this.baseline.totalTokens, billing: 'subscription', cost: null };
        }
        this.totals = totals;
      }
    }
    if (method === 'thread/compacted') { this.compacted = true; this.compactionSequence++; }
    if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
      this.progress?.('reasoning', typeof params.delta === 'string' ? { text: params.delta, kind: method === 'item/reasoning/summaryTextDelta' ? 'summary' : 'reasoning' } : undefined);
    } else if (method.startsWith('item/reasoning/')) this.progress?.('reasoning');
    if (method === 'item/agentMessage/delta' && typeof params.itemId === 'string' && typeof params.delta === 'string') {
      this.progress?.('responding');
      this.texts.set(params.itemId, (this.texts.get(params.itemId) ?? '') + params.delta);
    }
    if (method === 'item/started' || method === 'item/completed') {
      const item = record(params.item);
      if (typeof item.type === 'string') this.itemTypes.add(item.type);
      if (item.type === 'reasoning') this.progress?.('reasoning');
      if (item.type === 'dynamicToolCall') this.progress?.('tool-proposal');
      if (item.type === 'contextCompaction') { this.compacted = true; if (method === 'item/completed') this.compactionSequence++; }
      if (item.type === 'agentMessage' && typeof item.id === 'string' && typeof item.text === 'string') this.texts.set(item.id, item.text);
    }
    if (method === 'turn/completed') {
      const turn = record(params.turn);
      if (typeof turn.id !== 'string' || typeof turn.status !== 'string') return;
      const error = turn.error ? record(turn.error) : null;
      const result: CodexTurn = { threadId: this.threadId!, turnId: turn.id, status: turn.status, text: [...this.texts.values()].join('\n'),
        itemTypes: [...this.itemTypes], compacted: this.compacted, contextWindow: this.contextWindow, usage: { ...this.usage },
        errorCode: codexErrorCode(error) };
      if (turn.id !== this.activeTurn && this.activeTurn !== 'starting') return;
      if (this.activeTurn === 'starting') this.activeTurn = turn.id;
      this.completed.set(turn.id, result);
      if (turn.id === this.activeTurn) this.waiter?.resolve(result);
    }
  };
  constructor(private readonly client: CodexClient, private readonly model = requestedCodexModel, private readonly progress?: ModelProgressReport,
    private readonly rejectedTool?: (failure: ToolFailure) => void, private readonly nativeWeb = false, private readonly webChanged?: () => void) {
    client.on('notification', this.notification); client.on('disconnect', this.onDisconnect);
  }
  start(cwd: string, instructions: string, tools: ToolSchema[], handler: ToolHandler, ephemeral = false, nativeResults = false) { return this.open(cwd, instructions, tools, handler, undefined, ephemeral, nativeResults); }
  resume(threadId: string, cwd: string, instructions: string, tools: ToolSchema[], handler: ToolHandler) { return this.open(cwd, instructions, tools, handler, threadId); }
  private async open(cwd: string, instructions: string, tools: ToolSchema[], handler: ToolHandler, resumeId?: string, ephemeral = false, nativeResults = false) {
    if (this.threadId) throw new Error('This Codex session already has a thread.');
    const discovery = await discoverCodex(this.client, this.model);
    if (discovery.account === 'chatgpt' && discovery.quota.ordinaryUsageAllowed === false) throw codexTurnError('usageLimitExceeded');
    if (discovery.account !== 'chatgpt' || !discovery.listed) throw new Error('The requested Codex subscription route is unavailable.');
    const effective = record(await this.client.request('config/read', { includeLayers: false }));
    const config = record(effective.config);
    const servers = config.mcp_servers && typeof config.mcp_servers === 'object' ? Object.keys(record(config.mcp_servers)) : [];
    if (servers.some(name => !/^[a-zA-Z0-9_-]+$/.test(name))) throw new Error('An inherited MCP server name cannot be disabled through this adapter.');
    const overrides = { ...minimalCodexConfig, ...(this.nativeWeb ? { web_search: 'live', 'features.standalone_web_search': true } : {}), ...Object.fromEntries(servers.map(name => [`mcp_servers.${name}.enabled`, false])) };
    const validators = new Map(tools.map(tool => [tool.function.name, new Ajv({ strict: false }).compile(tool.function.parameters)]));
    this.client.onRequest(async (method, params) => {
      if (this.closed || method !== 'item/tool/call' || params.threadId !== this.threadId || typeof params.turnId !== 'string' || typeof params.callId !== 'string' || typeof params.tool !== 'string' || params.namespace !== codexToolNamespace || params.turnId !== this.activeTurn) {
        const error = new Error('Unowned Codex request.');
        if (this.nativeWeb) { this.boundaryFailure = error; this.waiter?.reject(error); void this.client.close(); }
        throw error;
      }
      this.progress?.('tool-proposal');
      const validate = validators.get(params.tool), args = record(params.arguments);
      if (!validate && this.nativeWeb) { const error = new Error('Unadvertised Codex request.'); this.boundaryFailure = error; this.waiter?.reject(error); void this.client.close(); throw error; }
      if (!validate || !validate(args)) {
        const failure: ToolFailure = { kind: validate ? 'schema' : 'unknown_tool', tool: params.tool.slice(0, 64),
          issues: validate ? toolSchemaIssues(validate.errors, validate.schema, args) : [] };
        this.rejectedTool?.(failure);
        return { contentItems: [{ type: 'inputText', text: `No action was recorded or executed. Correct the native tool request using an available function. Validation: ${JSON.stringify(failure)}` }], success: false };
      }
      const key = `${params.turnId}:${params.callId}`, fingerprint = JSON.stringify({ name: params.tool, args });
      const prior = this.toolCalls.get(key);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error('A Codex call identity changed its arguments.');
        return prior.result;
      }
      const identity = { threadId: this.threadId!, turnId: params.turnId, callId: params.callId };
      const result = (async () => {
        try {
          const result = await handler(params.tool as string, args, identity);
          const contentItems: ({ type: 'inputText'; text: string } | { type: 'inputImage'; imageUrl: string })[] = [{ type: 'inputText', text: JSON.stringify(result instanceof CodexObservedResult ? result.value : result) }];
          if (result instanceof CodexObservedResult) for (const message of result.imageMessages) if (Array.isArray(message.content)) for (const part of message.content) {
            contentItems.push(part.type === 'text' ? { type: 'inputText', text: part.text } : { type: 'inputImage', imageUrl: part.image_url.url });
          }
          return { contentItems, success: true };
        }
        catch (error) { return { contentItems: [{ type: 'inputText', text: error instanceof CodexToolRejection ? error.message : 'The tool did not complete. Reconcile its observed outcome before repeating an effect.' }], success: false }; }
      })();
      this.toolCalls.set(key, { fingerprint, result });
      return result;
    });
    const started = record(await this.client.request(resumeId ? 'thread/resume' : 'thread/start', { cwd, model: this.model, modelProvider: 'openai',
      ...(resumeId ? { threadId: resumeId } : { ephemeral, allowProviderModelFallback: false, environments: [], selectedCapabilityRoots: [],
        dynamicTools: tools.length ? [{ type: 'namespace', name: codexToolNamespace, description: nativeResults ? 'Ada tools. Calls wait while Ada journals and executes the operation, then return its actual observed result.' : 'Ada tools. Calls record proposals for Ada to admit and execute after this turn.',
          tools: tools.map(tool => ({ type: 'function', name: tool.function.name, description: tool.function.description, inputSchema: tool.function.parameters })) }] : [] }),
      // Codex only proposes actions through Ada's native functions. Ada admits and executes them with its own tools.
      // A read-only Codex sandbox also tells the model it cannot propose Ada's write operations.
      sandbox: 'danger-full-access', approvalPolicy: 'never', baseInstructions: instructions, developerInstructions: '', config: overrides,
    }));
    const thread = record(started.thread);
    if (started.model !== this.model || started.modelProvider !== 'openai' || typeof thread.id !== 'string') throw new Error('Codex changed the requested route.');
    if (ephemeral && (thread.ephemeral !== true || thread.path != null)) throw new Error('Codex did not confirm a temporary thread.');
    if (resumeId && thread.id !== resumeId) throw new Error('Codex resumed a different thread.');
    if (resumeId && Array.isArray(thread.turns) && thread.turns.some(value => record(value).status === 'inProgress')) throw new Error('Codex still has active work. Reconcile or interrupt that turn before resuming.');
    this.threadId = thread.id;
    this.totals = resumeId ? null : { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    return { threadId: thread.id, model: started.model, sandbox: started.sandbox, instructionSources: started.instructionSources ?? [], discovery };
  }
  async run(text: string | CodexInput[], effort: CodexEffort = 'medium') {
    if (!this.threadId || this.activeTurn || this.closed || this.disconnected) throw new Error('Codex session is not ready for a turn.');
    this.baseline = this.totals ? { ...this.totals } : null;
    this.completed.clear(); this.toolCalls.clear();
    this.nativeWebItems.clear();
    this.texts.clear(); this.itemTypes.clear(); this.compacted = false;
    this.usage = { inputTokens: null, outputTokens: null, totalTokens: null, billing: 'subscription', cost: null };
    // Reserve the session while turn/start is in flight; completion can arrive before its response.
    this.activeTurn = 'starting';
    try {
      const response = record(await this.client.request('turn/start', { threadId: this.threadId, input: typeof text === 'string' ? [{ type: 'text', text }] : text, model: this.model, effort, summary: 'detailed', serviceTierForTurn: 'default' }));
      const turn = record(response.turn);
      if (typeof turn.id !== 'string') throw new Error('Codex returned no turn identity.');
      this.activeTurn = turn.id;
      if (this.disconnected) throw new Error('Codex disconnected; the turn needs reconciliation.');
      const completed = this.completed.get(turn.id);
      return completed ?? await new Promise<CodexTurn>((resolve, reject) => { this.waiter = { resolve, reject }; });
    } finally { this.waiter = undefined; this.activeTurn = undefined; }
  }
  async steer(text: string) {
    if (!this.threadId || !this.activeTurn || this.activeTurn === 'starting') throw new Error('There is no active Codex turn to steer.');
    return this.client.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.activeTurn, input: [{ type: 'text', text }] });
  }
  observation() {
    return { text: [...this.texts.values()].join('\n'), usage: { ...this.usage }, contextWindow: this.contextWindow, itemTypes: [...this.itemTypes], compactionSequence: this.compactionSequence };
  }
  assertNativeWebCompleted() { if (this.boundaryFailure) throw this.boundaryFailure; this.nativeWebItems.assertCompleted(); }
  async compact() {
    if (!this.threadId || this.activeTurn || this.closed || this.disconnected) throw new Error('Codex session is not ready for compaction.');
    this.baseline = this.totals ? { ...this.totals } : null;
    this.completed.clear(); this.toolCalls.clear(); this.texts.clear(); this.itemTypes.clear(); this.compacted = false;
    this.usage = { inputTokens: null, outputTokens: null, totalTokens: null, billing: 'subscription', cost: null };
    this.activeTurn = 'starting';
    try {
      await this.client.request('thread/compact/start', { threadId: this.threadId });
      if (this.disconnected) throw new Error('Codex disconnected; compaction needs reconciliation.');
      const completed = [...this.completed.values()].at(-1);
      return completed ?? await new Promise<CodexTurn>((resolve, reject) => { this.waiter = { resolve, reject }; });
    } finally { this.waiter = undefined; this.activeTurn = undefined; }
  }
  async interrupt() {
    if (!this.threadId || !this.activeTurn || this.activeTurn === 'starting') throw new Error('There is no acknowledged Codex turn to interrupt.');
    return this.client.request('turn/interrupt', { threadId: this.threadId, turnId: this.activeTurn });
  }
  async read() {
    if (!this.threadId) throw new Error('There is no Codex thread to reconcile.');
    return this.client.request('thread/read', { threadId: this.threadId, includeTurns: true });
  }
  close() {
    return this.closing ??= (async () => {
      this.closed = true;
      // Closing stdio also ends a turn whose start acknowledgement never arrived.
      const interrupt = this.activeTurn && this.activeTurn !== 'starting' ? this.interrupt().catch(() => {}) : Promise.resolve();
      await Promise.all([interrupt, this.client.close()]);
      this.client.off('notification', this.notification); this.client.off('disconnect', this.onDisconnect);
    })();
  }
}
