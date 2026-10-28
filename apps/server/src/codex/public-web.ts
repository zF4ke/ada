import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { CodexEffort, ModelUsage } from '../../../../packages/protocol/src/models.ts';
import { codexEfforts } from '../../../../packages/protocol/src/models.ts';
import { assertPublicDocumentUrl, publicDocumentUrl, type PublicResolver } from '../work/public-reader.ts';
import { CodexClient, launchPublicWebCodex, record, type RpcObject } from './client.ts';
import { discoverCodex } from './discovery.ts';
import { minimalCodexConfig } from './session.ts';
import instructions from '../../../../resources/prompts/public-web.md';
import writing from '../../../../resources/prompts/writing.md';

export type ResearchWebRequest = { question: string; urls?: string[] };
export type ResearchWebRoute = { model: string; effort: CodexEffort; serviceTier: 'default' };
export type ResearchWebObservation = { id: string; query: string; action: RpcObject | null; results: unknown[] | null; truncated: boolean };
export type ResearchWebResult = {
  kind: 'derived_public_web_research'; status: 'completed'; answer: string;
  sources: { url: string; title?: string }[]; observations: ResearchWebObservation[];
  model: string; effort: CodexEffort; serviceTier: 'default'; receivedAt: string; qualifications: string[]; truncated: boolean;
  usage: ModelUsage & { totalTokens: number | null; billing: 'subscription'; cost: null };
  binding: { accountIdentity: string; catalogIdentity: string; codexVersion: string };
};

export class CodexPublicWebError extends Error {
  constructor(message: string, readonly usage: ResearchWebResult['usage'], cause?: unknown) {
    super(message, { cause }); this.name = 'CodexPublicWebError';
  }
}

/** The caller must retain operation ownership instead of replaying an unreleased helper. */
export class CodexPublicWebReleaseError extends CodexPublicWebError {
  readonly released = false;
  readonly diagnostic: { workspaceRetained: true; processReleaseConfirmed: false; workspaceName?: string; jobAttempt?: string };
  constructor(usage: ResearchWebResult['usage'], cause?: unknown, diagnostic: { workspaceName?: string; jobAttempt?: string } = {}) {
    super('The public research process did not confirm release. Its temporary workspace was retained.', usage, cause);
    this.name = 'CodexPublicWebReleaseError';
    this.diagnostic = { workspaceRetained: true, processReleaseConfirmed: false, ...diagnostic };
  }
}

const qualifiedVersions = new Set(['0.164.0', '0.165.0']);
export function publicWebCodexVersion(agent: string): string {
  const version = agent.match(/^ada\/(\d+\.\d+\.\d+)(?=\s|$)/)?.[1];
  if (!version || !qualifiedVersions.has(version)) throw new Error('This Codex version has not been qualified for public web research.');
  return version;
}
const allowedItems = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'contextCompaction', 'webSearch']);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const qualifications = [
  'This is a model-derived report, not an original publisher body. Native web metadata can omit source text, requests and fetch times.',
  'Citations and provider result entries require independent source verification when exact text, current counters or proof of absence matters.',
  'Native internal web reads run inside one admitted research operation. Activity item counts do not equal HTTP request counts.',
];
export const publicWebCodexConfig = { ...minimalCodexConfig, web_search: 'live', 'features.standalone_web_search': true };

/** A bounded public read using the caller's exact subscription route. It never retains knowledge. */
export class CodexPublicWeb {
  constructor(private readonly directory: string, private readonly launch: (cwd: string, model: string, signal: AbortSignal) => Promise<CodexClient> = launchPublicWebCodex,
    private readonly deadlineMs = 180_000, private readonly resolver?: PublicResolver) {}

  async run(route: ResearchWebRoute, request: ResearchWebRequest, signal: AbortSignal): Promise<ResearchWebResult> {
    signal.throwIfAborted();
    if (!route.model || route.model.length > 200 || /[\u0000-\u001f]/.test(route.model) || route.serviceTier !== 'default' || !codexEfforts.includes(route.effort)) throw new Error('The selected Codex research route is invalid.');
    if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 8000 || request.urls && (!Array.isArray(request.urls) || request.urls.length > 8 || request.urls.some(url => typeof url !== 'string' || url.length > 2000 || !publicDocumentUrl(url)))) throw new Error('Public research requires a bounded question and public HTTPS document URLs without credentials or query parameters.');
    const literals = [...request.question.matchAll(/\b(?:[a-z][a-z0-9+.-]*:\/{1,2}|(?:file|mailto|data|javascript|blob|about):)[^\s<>"'`]+/gi)].map(match => match[0].replace(/[)\]}>.,;!?]+$/, ''));
    const supplied = [...(request.urls ?? []), ...literals];
    if (supplied.some(url => url.length > 2000 || !publicDocumentUrl(url))) throw new Error('Public research accepts only public HTTPS document URLs without credentials or query parameters.');
    const destinations = [...new Set(supplied.map(url => publicDocumentUrl(url)!))];
    if (destinations.length > 8) throw new Error('Public research accepts at most eight supplied document URLs.');
    if (destinations.length) {
      const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.min(5000, this.deadlineMs))]);
      await Promise.all(destinations.map(url => assertPublicDocumentUrl(url, lookupSignal, this.resolver)));
    }
    signal.throwIfAborted();
    const input = structuredClone(request), selected = structuredClone(route);
    if (input.urls) input.urls = input.urls.map(url => publicDocumentUrl(url)!);
    const root = resolve(this.directory); await mkdir(root, { recursive: true });
    const cwd = await mkdtemp(join(root, 'public-web-'));
    let client: CodexClient | undefined, threadId: string | undefined, turnId: string | undefined, failed: Error | undefined;
    let settled = false, done: (value: RpcObject) => void = () => {}, rejectDone: (error: Error) => void = () => {};
    const completed = new Promise<RpcObject>((resolveDone, reject) => { done = resolveDone; rejectDone = reject; });
    void completed.catch(() => {});
    let stopping: Promise<void> | undefined;
    const stop = () => !client ? Promise.resolve() : stopping ??= (async () => {
      if (client && threadId && turnId) await client.request('turn/interrupt', { threadId, turnId }, { timeoutMs: 2000 }).catch(() => {});
      await client?.close();
    })();
    const fail = (error: Error) => { if (!failed) failed = error; if (!settled) { settled = true; rejectDone(error); } void stop().catch(() => {}); };
    const abort = () => fail(signal.reason instanceof Error ? signal.reason : new Error('Public research was cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
    const deadlineAbort = new AbortController(), executionSignal = AbortSignal.any([signal, deadlineAbort.signal]);
    const timer = setTimeout(() => { const error = new Error('Public research reached its time limit.'); deadlineAbort.abort(error); fail(error); }, this.deadlineMs);
    const messages = new Map<string, string>(), observations = new Map<string, ResearchWebObservation>(), itemFingerprints = new Map<string, string>();
    let metadataBytes = 0, answerBytes = 0, truncated = false;
    let usage: ResearchWebResult['usage'] = { inputTokens: null, outputTokens: null, totalTokens: null, cost: null, accounting: 'unknown', billing: 'subscription' };
    const assertCurrent = () => { signal.throwIfAborted(); if (failed) throw failed; };
    const accountIdentity = async () => {
      const response = record(await client!.request('account/read', { refreshToken: false })), account = response.account == null ? {} : record(response.account);
      if (account.type !== 'chatgpt' || typeof account.email !== 'string' || !account.email) throw new Error('The Codex subscription account identity is unavailable.');
      return hash({ type: account.type, email: account.email, id: account.id ?? account.accountId ?? null });
    };
    try {
      assertCurrent();
      client = await this.launch(cwd, selected.model, executionSignal); assertCurrent();
      const version = publicWebCodexVersion(client.serverAgent);
      if (!client.catalog || !/^[a-f0-9]{64}$/.test(client.catalog.identity) || !await client.catalog.current()) throw new Error('The Codex model catalog changed before public research.');
      const catalogIdentity = client.catalog.identity, identity = await accountIdentity();
      const discovery = await discoverCodex(client, selected.model); assertCurrent();
      if (discovery.account !== 'chatgpt' || !discovery.listed || discovery.quota.ordinaryUsageAllowed === false) throw new Error('The selected Codex research route is unavailable or quota-limited.');
      client.onRequest(async () => { const error = new Error('Public research requested an unsupported client-side tool.'); fail(error); throw error; });
      client.on('disconnect', () => { if (!settled) fail(new Error('Codex disconnected before public research completed.')); });
      client.on('notification', (method: string, params: RpcObject) => {
        if (params.threadId !== threadId || failed) return;
        try {
          if (method === 'turn/started') { const turn = record(params.turn); if (!turnId && typeof turn.id === 'string') turnId = turn.id; }
          if (typeof params.turnId === 'string' && turnId && params.turnId !== turnId) throw new Error('Public research received a different native turn.');
          if (method === 'thread/tokenUsage/updated') {
            const total = record(record(params.tokenUsage).total);
            if (['inputTokens', 'outputTokens', 'totalTokens'].every(key => Number.isSafeInteger(total[key]) && Number(total[key]) >= 0)) usage = { ...usage, inputTokens: Number(total.inputTokens), outputTokens: Number(total.outputTokens), totalTokens: Number(total.totalTokens) };
          }
          if (method === 'item/started' || method === 'item/completed') {
            const item = record(params.item);
            if (typeof item.type !== 'string' || !allowedItems.has(item.type)) throw new Error('Public research used an unsupported native item.');
            if (method !== 'item/completed') return;
            if (item.type === 'agentMessage') {
              if (typeof item.id !== 'string' || typeof item.text !== 'string') throw new Error('Public research returned an invalid answer.');
              if (messages.has(item.id)) { if (messages.get(item.id) !== item.text) throw new Error('A native answer changed its identity.'); return; }
              answerBytes += Buffer.byteLength(item.text);
              if (answerBytes > 32_000 || messages.size >= 32) throw new Error('Public research exceeded its answer limit.');
              messages.set(item.id, item.text);
            }
            if (item.type === 'webSearch') {
              if (typeof item.id !== 'string' || !item.id || item.id.length > 200 || typeof item.query !== 'string' || item.query.length > 8000 || item.results != null && !Array.isArray(item.results)) throw new Error('Public research returned invalid web metadata.');
              const fingerprint = hash(item);
              if (itemFingerprints.has(item.id)) { if (itemFingerprints.get(item.id) !== fingerprint) throw new Error('A native web observation changed its identity.'); return; }
              if (observations.size >= 24) throw new Error('Public research exceeded its web observation limit.');
              itemFingerprints.set(item.id, fingerprint);
              const bytes = Buffer.byteLength(JSON.stringify(item));
              const omit = bytes > 16_000 || metadataBytes + bytes > 60_000;
              const observation: ResearchWebObservation = { id: item.id, query: omit ? item.query.slice(0, 256) : item.query, action: omit || item.action == null ? null : record(structuredClone(item.action)), results: omit || item.results == null ? null : structuredClone(item.results) as unknown[], truncated: omit };
              if (omit) truncated = true;
              metadataBytes += Buffer.byteLength(JSON.stringify(observation));
              if (metadataBytes > 64_000) throw new Error('Public research exceeded its retained metadata limit.');
              observations.set(item.id, observation);
            }
          }
          if (method === 'turn/completed') {
            const turn = record(params.turn);
            if (turnId && turn.id !== turnId) throw new Error('Public research completed a different native turn.');
            if (!settled) { settled = true; done(turn); }
          }
        } catch (error) { fail(error instanceof Error ? error : new Error('Public research protocol failed.')); }
      });
      const effective = record(await client.request('config/read', { includeLayers: false })), config = record(effective.config);
      const servers = config.mcp_servers ? Object.keys(record(config.mcp_servers)) : [];
      if (servers.some(name => !/^[a-zA-Z0-9_-]+$/.test(name))) throw new Error('An inherited connector cannot be disabled for public research.');
      const response = record(await client.request('thread/start', { cwd, model: selected.model, modelProvider: 'openai', ephemeral: true, allowProviderModelFallback: false,
        environments: [], selectedCapabilityRoots: [], dynamicTools: [], sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: `${instructions}\n\n${writing}`, developerInstructions: '',
        config: { ...publicWebCodexConfig, ...Object.fromEntries(servers.map(name => [`mcp_servers.${name}.enabled`, false])) } }));
      assertCurrent();
      const thread = record(response.thread);
      if (response.model !== selected.model || response.modelProvider !== 'openai' || typeof thread.id !== 'string' || thread.ephemeral !== true || thread.path != null) throw new Error('Codex changed the temporary public research route.');
      const sources = response.instructionSources ?? [];
      const knownGlobal = resolve(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'AGENTS.md').toLowerCase();
      if (!Array.isArray(sources) || sources.some(source => typeof source !== 'string' || resolve(source).toLowerCase() !== knownGlobal)) throw new Error('Unexpected instructions were loaded for public research.');
      threadId = thread.id;
      const started = record(await client.request('turn/start', { threadId, model: selected.model, effort: selected.effort, summary: 'detailed', serviceTierForTurn: selected.serviceTier,
        input: [{ type: 'text', text: JSON.stringify({ question: input.question, ...(input.urls ? { urls: input.urls } : {}) }) }] }));
      const startedTurn = record(started.turn);
      if (typeof startedTurn.id !== 'string' || turnId && startedTurn.id !== turnId) throw new Error('Public research returned an invalid native turn.');
      turnId = startedTurn.id;
      const turn = await completed; assertCurrent();
      if (turn.status !== 'completed') throw new Error('Public research did not complete.');
      const finalDiscovery = await discoverCodex(client, selected.model); assertCurrent();
      if (finalDiscovery.account !== 'chatgpt' || !finalDiscovery.listed) throw new Error('The selected Codex research route changed before publication.');
      if (!await client.catalog.current() || await accountIdentity() !== identity) throw new Error('The Codex account or catalog changed during public research.');
      const answer = [...messages.values()].at(-1)?.trim();
      if (!answer || !observations.size) throw new Error('Public research did not provide an answer with observed web activity.');
      const links = new Map<string, { url: string; title?: string }>();
      for (const observation of observations.values()) for (const result of observation.results ?? []) {
        if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string' || !publicDocumentUrl(result.url)) continue;
        if (links.size >= 48) { truncated = true; break; }
        const title = 'title' in result && typeof result.title === 'string' ? result.title.slice(0, 500) : undefined;
        links.set(result.url, { url: result.url, ...(title ? { title } : {}) });
      }
      return { kind: 'derived_public_web_research', status: 'completed', answer, sources: [...links.values()], observations: [...observations.values()], ...selected,
        receivedAt: new Date().toISOString(), qualifications: [...qualifications, ...(destinations.length ? ['Supplied URL hosts passed a public-address check before dispatch. DNS is not pinned; subsequent native web requests remain provider-controlled.'] : []), ...(sources.length ? ['The known owner global AGENTS instruction source was reported. No owner conversation or task history was supplied; blank-slate instruction isolation is not established.'] : []),
          ...(finalDiscovery.quota.ordinaryUsageAllowed === false ? ['Codex reported exhausted allowance after this completed read; further calls may be unavailable.'] : [])], truncated, usage,
        binding: { accountIdentity: identity, catalogIdentity, codexVersion: version } };
    } catch (error) {
      const cause = failed ?? error;
      failed = new CodexPublicWebError(cause instanceof Error ? cause.message : 'Public research failed.', { ...usage }, cause);
      settled = true;
      throw failed;
    } finally {
      clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (client) {
        let closeError: unknown, closeTimer: ReturnType<typeof setTimeout> | undefined;
        try { await Promise.race([failed ? stop() : client.close(), new Promise<never>((_resolve, reject) => { closeTimer = setTimeout(() => reject(new Error('Public research teardown exceeded its time limit.')), 5000); })]); }
        catch (error) { closeError = error; }
        finally { clearTimeout(closeTimer); }
        if (!await client.confirmReleased()) throw new CodexPublicWebReleaseError({ ...usage }, failed ?? closeError, { workspaceName: basename(cwd), ...(client.releaseAttemptId ? { jobAttempt: client.releaseAttemptId } : {}) });
        if (closeError && !failed) failed = new CodexPublicWebError(closeError instanceof Error ? closeError.message : 'Public research teardown failed after process release.', { ...usage }, closeError);
      }
      if (dirname(cwd) !== root || !basename(cwd).startsWith('public-web-')) throw new Error('Unexpected public research workspace.');
      await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      assertCurrent();
    }
  }
}
