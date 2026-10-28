import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { CodexClient, record } from './client.ts';
import { ModelError } from '../models/json.ts';
import type { CodexEffort, NativePublicWebEvidence, NativePublicWebGrant, NativeWebObservation } from '../../../../packages/protocol/src/models.ts';

export const nativeWebPolicy = 'codex-native-public-web-v1' as const;
export type NativeWebAdmission = { grant: NativePublicWebGrant; authorize(): Promise<void> };
export const nativeWebDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const invalid = () => new ModelError('codex_boundary', 'Native public web observations did not match the admitted Codex turn.');
export function validateNativeWebGrant(value: unknown): NativePublicWebGrant {
  const grant = record(value), uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (grant.version !== 1 || grant.policy !== nativeWebPolicy || !Number.isSafeInteger(grant.taskRevision) || Number(grant.taskRevision) < 1 ||
      ['taskId', 'generation', 'activationId', 'operationId'].some(key => typeof grant[key] !== 'string' || !uuid.test(grant[key] as string)) ||
      Object.keys(grant).some(key => !['version', 'policy', 'taskId', 'taskRevision', 'generation', 'activationId', 'operationId'].includes(key))) throw invalid();
  return structuredClone(grant) as NativePublicWebGrant;
}

export class NativeWebReleaseError extends Error {
  constructor(readonly processAttemptId?: string) { super('Codex native web process release could not be confirmed. The operation remains held.'); }
}
export async function closeNativeWeb(client: CodexClient) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([client.close(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new NativeWebReleaseError(client.releaseAttemptId)), 3500); })]); }
  catch { throw new NativeWebReleaseError(client.releaseAttemptId); }
  finally { clearTimeout(timer); }
  if (!await client.confirmReleased()) throw new NativeWebReleaseError(client.releaseAttemptId);
}

/** Receipts come from the owned app-server channel, never model-authored JSON. */
export class NativeWebItems {
  private readonly items = new Map<string, NativeWebObservation>();
  private size = 0;
  accept(method: string, params: Record<string, unknown>, threadId: string, turnId: string) {
    const item = record(params.item);
    if (item.type !== 'webSearch') return;
    if (params.threadId !== threadId || params.turnId !== turnId || typeof item.id !== 'string' || !item.id || item.id.length > 256 ||
        typeof item.query !== 'string' || item.query.length > 8192 || method !== 'item/started' && method !== 'item/completed') throw invalid();
    const action = item.action == null ? null : record(item.action);
    if (action && !['search', 'openPage', 'findInPage', 'other'].includes(String(action.type))) throw invalid();
    if (action && (['query', 'url', 'pattern'].some(key => action[key] != null && typeof action[key] !== 'string') ||
        action.queries != null && (!Array.isArray(action.queries) || action.queries.some(query => typeof query !== 'string')))) throw invalid();
    if (item.results != null && !Array.isArray(item.results)) throw invalid();
    const observation = { id: item.id, threadId, turnId, state: method === 'item/completed' ? 'completed' : 'started', query: item.query,
      action: action == null ? null : structuredClone(action), ...(item.results !== undefined ? { results: structuredClone(item.results) } : {}) } as NativeWebObservation;
    const previous = this.items.get(item.id);
    if (previous?.state === 'completed' && nativeWebDigest(previous) !== nativeWebDigest(observation)) throw invalid();
    const size = this.size - (previous ? Buffer.byteLength(JSON.stringify(previous)) : 0) + Buffer.byteLength(JSON.stringify(observation));
    if (size > 512 * 1024 || !previous && this.items.size >= 64) throw invalid();
    this.size = size; this.items.set(item.id, observation);
  }
  snapshot() { return structuredClone([...this.items.values()]); }
  clear() { this.items.clear(); this.size = 0; }
  assertCompleted() { if ([...this.items.values()].some(item => item.state !== 'completed')) throw invalid(); }
}

export function assertNativeInstructionSources(sources: unknown) {
  const global = resolve(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'AGENTS.md').toLowerCase();
  if (!Array.isArray(sources) || sources.some(source => typeof source !== 'string' || resolve(source).toLowerCase() !== global)) throw invalid();
}
export async function nativeWebBinding(client: CodexClient, model: string, effort: CodexEffort): Promise<NativePublicWebEvidence['binding']> {
  const version = /^ada\/(\d+\.\d+\.\d+)(?:\s|$)/.exec(client.serverAgent)?.[1];
  if (version !== '0.165.0' || !client.catalog) throw new ModelError('codex_boundary', 'This Codex executable or catalog is not qualified for native public web.');
  const response = record(await client.request('account/read', { refreshToken: false })), account = record(response.account);
  if (account.type !== 'chatgpt' || typeof account.email !== 'string' || !account.email) throw invalid();
  const configuration = record(record(await client.request('config/read', { includeLayers: false })).config);
  const providers = configuration.model_providers == null ? {} : record(configuration.model_providers), openai = providers.openai == null ? {} : record(providers.openai);
  const base = openai.base_url ?? 'https://chatgpt.com/backend-api/codex';
  if (base !== 'https://chatgpt.com/backend-api/codex') throw new ModelError('codex_boundary', 'Native public web requires the qualified OpenAI subscription endpoint.');
  const catalog = client.catalog.identity(model);
  if (await client.catalog.current(model) !== catalog) throw invalid();
  return { account: nativeWebDigest({ email: account.email, plan: account.planType ?? null }), model, effort, tier: 'default', providerBase: base, catalog, executableVersion: version };
}
