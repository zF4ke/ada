import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { codexChoices, codexModelName, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { launchCodex } from './client.ts';
import { discoverCodex } from './discovery.ts';
import { CodexProposals } from './proposal.ts';
import { ModelError } from '../models/json.ts';
import { CodexCatalogError } from './catalog.ts';

export class CodexRoute {
  readonly adapter: CodexProposals;
  private metadata: ModelMetadata[] = codexChoices.map(choice => ({ id: choice.id, name: choice.name, observedAt: '', modalities: [], endpoints: [], intelligence: null }));
  private status: { available: boolean; error?: string; usedPercent: number | null } = { available: false, usedPercent: null };
  private refreshing?: Promise<void>;
  private discoveredAt = 0;
  private quotaExhausted = false;
  private listed = new Set<string>();
  private readonly capacity = new Map<string, number>();
  constructor(private readonly directory: string, private readonly launch = launchCodex, private readonly now = Date.now) { this.adapter = new CodexProposals(directory, launch, (capacity, model) => { this.capacity.set(model, capacity); }); }
  contextWindow(model: string) { return this.capacity.get(codexModelName(model)); }
  read() { return structuredClone(this.metadata); }
  /** A completed read may consume the last quota without changing its route identity. */
  publicationMetadata(model: string) {
    const metadata = this.metadata.find(entry => entry.id === model);
    if (!metadata) throw new ModelError('codex_unavailable', 'This Codex model is unavailable.');
    if (metadata.endpoints.length) return structuredClone(metadata);
    if (!this.quotaExhausted || !this.listed.has(codexModelName(model))) throw new ModelError('codex_unavailable', metadata.error ?? 'Codex is unavailable.');
    return structuredClone({ ...metadata, error: undefined, endpoints: [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: this.capacity.get(codexModelName(model)) ?? 0 }] });
  }
  state() { return { ...this.status }; }
  configured(model: string) { return Boolean(this.metadata.find(entry => entry.id === model)?.endpoints.length) || this.quotaExhausted && this.listed.has(codexModelName(model)); }
  refresh() {
    return this.refreshing ??= this.discover().finally(() => { this.refreshing = undefined; });
  }
  private async discover() {
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    let client;
    try {
      client = await this.launch(cwd);
      const result = await discoverCodex(client);
      this.quotaExhausted = result.account === 'chatgpt' && result.quota.ordinaryUsageAllowed === false;
      this.listed = new Set(result.models.map(model => model.id));
      const accountError = result.account !== 'chatgpt' ? 'Sign in to Codex with your ChatGPT account.' : result.quota.ordinaryUsageAllowed === false ? 'Your Codex allowance is currently exhausted.' : undefined;
      this.metadata = this.metadata.map(metadata => {
        const discovered = result.models.find(model => model.id === codexModelName(metadata.id));
        const error = accountError ?? (discovered ? undefined : `${metadata.name} is not available in this Codex account.`);
        return { ...metadata, observedAt: result.observedAt, modalities: discovered?.inputModalities ?? [], error,
          endpoints: error ? [] : [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: this.capacity.get(codexModelName(metadata.id)) ?? 0 }] };
      });
      const available = this.metadata.some(metadata => metadata.endpoints.length > 0);
      const error = available ? undefined : accountError ?? 'The configured Codex models are not available in this account.';
      this.status = { available, usedPercent: result.quota.primaryUsedPercent, ...(error ? { error } : {}) };
      this.discoveredAt = this.now();
    } catch (error) {
      this.quotaExhausted = false;
      this.listed.clear();
      this.status = { available: false, usedPercent: null, error: error instanceof CodexCatalogError ? error.message : 'Ada could not start Codex. Check the Codex CLI installation, then check this connection again.' };
      this.metadata = this.metadata.map(metadata => ({ ...metadata, endpoints: [], error: this.status.error }));
    } finally { await client?.close(); }
  }
  async admit(model: string, capabilities: { images: boolean }) {
    // Every actual CodexSession still checks the account, quota and selected model afresh.
    // Avoid launching an additional discovery process for each admission in a short burst.
    if (!this.status.available || this.now() - this.discoveredAt >= 60_000) await this.refresh();
    const metadata = this.metadata.find(entry => entry.id === model);
    if (this.quotaExhausted) throw new ModelError('codex_usageLimitExceeded', 'Your Codex allowance is currently exhausted.', true, 60_000);
    if (!metadata?.endpoints.length) throw new ModelError('codex_unavailable', metadata?.error ?? 'Codex is unavailable.');
    if (capabilities.images && !metadata.modalities.includes('image')) throw new ModelError('unsupported_input', 'The selected Codex model does not report image input support.');
    return structuredClone(metadata);
  }
}
