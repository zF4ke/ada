import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { codexChoice, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { launchCodex } from './client.ts';
import { discoverCodex } from './discovery.ts';
import { CodexProposals } from './proposal.ts';
import { ModelError } from '../models/json.ts';

export class CodexRoute {
  readonly adapter: CodexProposals;
  private metadata: ModelMetadata = { id: codexChoice.id, name: codexChoice.name, observedAt: '', modalities: ['text', 'image'], endpoints: [], intelligence: null };
  private status: { available: boolean; error?: string; usedPercent: number | null } = { available: false, usedPercent: null };
  private refreshing?: Promise<void>;
  private capacity?: number;
  constructor(private readonly directory: string) { this.adapter = new CodexProposals(directory, undefined, capacity => { this.capacity = capacity; }); }
  contextWindow() { return this.capacity; }
  read() { return structuredClone(this.metadata); }
  state() { return { ...this.status }; }
  refresh() {
    return this.refreshing ??= this.discover().finally(() => { this.refreshing = undefined; });
  }
  private async discover() {
    const cwd = join(this.directory, 'codex-workspace');
    await mkdir(cwd, { recursive: true });
    let client;
    try {
      client = await launchCodex(cwd);
      const result = await discoverCodex(client);
      const available = result.account === 'chatgpt' && result.listed && result.quota.ordinaryUsageAllowed !== false;
      const error = available ? undefined : result.account !== 'chatgpt' ? 'Sign in to Codex with your ChatGPT account.' : !result.listed ? 'GPT-6-Astra is not available in this Codex account.' : 'Your Codex allowance is currently exhausted.';
      this.status = { available, usedPercent: result.quota.primaryUsedPercent, ...(error ? { error } : {}) };
      this.metadata = { ...this.metadata, observedAt: result.observedAt, error, endpoints: available ? [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: 0 }] : [] };
    } catch {
      this.status = { available: false, usedPercent: null, error: 'Install Codex and sign in with your ChatGPT account.' };
      this.metadata = { ...this.metadata, endpoints: [], error: this.status.error };
    } finally { await client?.close(); }
  }
  async admit() {
    await this.refresh();
    if (!this.status.available) throw new ModelError('codex_unavailable', this.status.error ?? 'Codex is unavailable.');
    return this.read();
  }
}
