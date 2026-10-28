import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { codexChoices, codexModelName, isCodexModel, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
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
  private preferred?: string;
  private readonly capacity = new Map<string, number>();
  constructor(private readonly directory: string, private readonly launch = launchCodex, private readonly now = Date.now) { this.adapter = new CodexProposals(directory, launch, (capacity, model) => { this.capacity.set(model, capacity); }); }
  contextWindow(model: string) { return this.capacity.get(codexModelName(model)); }
  read() { return structuredClone(this.metadata); }
  state() { return { ...this.status }; }
  configured(model: string) { return Boolean(this.metadata.find(entry => entry.id === model)?.endpoints.length) || this.quotaExhausted && this.listed.has(codexModelName(model)); }
  /** A usable replacement when the selected model is not in the account: an enabled one first, then Codex's default. */
  replacement(selected: string, enabled: string[]) {
    if (!this.status.available || this.configured(selected)) return undefined;
    const usable = (id: string) => Boolean(this.metadata.find(entry => entry.id === id)?.endpoints.length);
    return enabled.find(id => isCodexModel(id) && usable(id)) ?? (this.preferred && usable(`codex/${this.preferred}`) ? `codex/${this.preferred}` : undefined);
  }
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
      // The account's plan decides the models. Hidden entries are Codex internals, not choices.
      const visible = result.models.filter(model => !model.hidden && isCodexModel(`codex/${model.id}`));
      this.preferred = (visible.find(model => model.isDefault) ?? visible[0])?.id;
      this.metadata = visible.map(model => ({ id: `codex/${model.id}`, name: model.name, observedAt: result.observedAt, modalities: model.inputModalities, intelligence: null,
        ...(model.efforts.length ? { reasoning: { supportedEfforts: model.efforts } } : {}), ...(accountError ? { error: accountError } : {}),
        endpoints: accountError ? [] : [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: this.capacity.get(model.id) ?? 0 }] }));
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
    if (!metadata?.endpoints.length) throw new ModelError('codex_unavailable', metadata?.error ?? (this.status.available ? 'This model is not available in this Codex account. Choose one of its listed models.' : this.status.error ?? 'Codex is unavailable.'));
    if (capabilities.images && !metadata.modalities.includes('image')) throw new ModelError('unsupported_input', 'The selected Codex model does not report image input support.');
    return structuredClone(metadata);
  }
}
