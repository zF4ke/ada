import { record, type CodexClient } from './client.ts';

export const requestedCodexModel = 'gpt-6-astra';
export type CodexDiscovery = {
  account: 'chatgpt' | 'unavailable'; plan: string | null; observedAt: string;
  models: { id: string; name: string; inputModalities: string[]; hidden: boolean; isDefault: boolean; efforts: string[] }[];
  requested: string; listed: boolean; inferenceVerified: false;
  quota: { available: boolean; ordinaryUsageAllowed: boolean | null; primaryUsedPercent: number | null; secondaryUsedPercent: number | null };
};
/** A listed model is a candidate, not proof of account eligibility for a completed turn. */
export async function discoverCodex(client: Pick<CodexClient, 'request'>, requested = requestedCodexModel): Promise<CodexDiscovery> {
  const response = record(await client.request('account/read', { refreshToken: false }));
  const account = response.account ? record(response.account) : null;
  const result: CodexDiscovery = { account: account?.type === 'chatgpt' ? 'chatgpt' : 'unavailable', plan: typeof account?.planType === 'string' ? account.planType : null,
    observedAt: new Date().toISOString(), models: [], requested, listed: false, inferenceVerified: false,
    quota: { available: false, ordinaryUsageAllowed: null, primaryUsedPercent: null, secondaryUsedPercent: null } };
  if (result.account !== 'chatgpt') return result; // No API-key or other-provider fallback.
  let cursor: string | null = null;
  const cursors = new Set<string>(), identities = new Set<string>();
  do {
    const page = record(await client.request('model/list', { cursor, limit: 100, includeHidden: true }));
    if (!Array.isArray(page.data)) throw new Error('Codex model inventory is invalid.');
    for (const raw of page.data) {
      const model = record(raw), id = typeof model.model === 'string' ? model.model : model.id;
      if (typeof id !== 'string' || !id) throw new Error('Codex returned an invalid model identity.');
      if (identities.has(id)) continue;
      identities.add(id);
      const efforts = Array.isArray(model.supportedReasoningEfforts) ? model.supportedReasoningEfforts
        .map(option => option && typeof option === 'object' ? (option as Record<string, unknown>).reasoningEffort : undefined)
        .filter((value): value is string => typeof value === 'string') : [];
      result.models.push({ id, name: typeof model.displayName === 'string' ? model.displayName : id, hidden: model.hidden === true, isDefault: model.isDefault === true, efforts,
        inputModalities: Array.isArray(model.inputModalities) ? model.inputModalities.filter((value): value is string => typeof value === 'string') : [] });
    }
    cursor = typeof page.nextCursor === 'string' ? page.nextCursor : null;
    if (cursor && cursors.has(cursor)) throw new Error('Codex repeated its model inventory cursor.');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  result.listed = identities.has(requested);
  try {
    const quota = record(await client.request('account/rateLimits/read')), limits = record(quota.rateLimits);
    const used = (value: unknown) => { const raw = value ? record(value).usedPercent : null; return typeof raw === 'number' && Number.isFinite(raw) ? raw : null; };
    result.quota = { available: true, ordinaryUsageAllowed: typeof quota.ordinaryUsageAllowed === 'boolean' ? quota.ordinaryUsageAllowed : null,
      primaryUsedPercent: used(limits.primary), secondaryUsedPercent: used(limits.secondary) };
  } catch { /* Keep quota unavailable, never infer unlimited access or a zero bill. */ }
  return result;
}
