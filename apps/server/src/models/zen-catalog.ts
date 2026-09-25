import { createHash } from 'node:crypto';
import { zenChoice, type ModelMetadata, type ZenPolicy } from '../../../../packages/protocol/src/models.ts';
import { ModelError, object } from './json.ts';

export const zenSources = {
  catalog: 'https://opencode.ai/zen/v1/models',
  metadata: 'https://models.dev/api.json',
  documentation: 'https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/web/src/content/docs/zen.mdx',
};
const unavailable = () => new ModelError('metadata_unavailable', 'Zen’s current free offer could not be verified. Refresh model information.');
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
function section(document: string, heading: string) {
  const parts = document.split(new RegExp(`^## ${heading}\\s*$`, 'm'));
  if (parts.length !== 2) throw unavailable();
  return parts[1]!.split(/^## /m)[0]!;
}
function unique<T>(values: T[]): T { if (values.length !== 1) throw unavailable(); return values[0]!; }
function rows(section: string) { return section.split('\n').filter(line => line.trim().startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.replaceAll('`', '').trim())); }

/** Published evidence, not a provider-enforced spending cap or account entitlement. */
export function parseZenEvidence(catalog: unknown, metadata: unknown, document: string, observedAt = new Date().toISOString()): { metadata: ModelMetadata; policy: ZenPolicy } {
  const inventory = object(catalog).data;
  if (!Array.isArray(inventory)) throw unavailable();
  unique(inventory.filter(value => object(value).id === zenChoice.id));
  const model = object(object(object(object(metadata).opencode).models)[zenChoice.id]), cost = object(model.cost);
  if (model.id !== zenChoice.id || cost.input !== 0 || cost.output !== 0 || cost.cache_read !== 0 || Object.entries(cost).some(([key, value]) => !['input', 'output', 'cache_read'].includes(key) || value !== 0)) throw unavailable();
  const endpoint = unique(rows(section(document, 'Endpoints')).filter(row => row[1] === zenChoice.id));
  if (endpoint[2] !== 'https://opencode.ai/zen/v1/responses') throw unavailable();
  const pricing = section(document, 'Pricing'), price = unique(rows(pricing).filter(row => row[0] === endpoint[0]));
  if (price.length !== 5 || price[1] !== 'Free' || price[2] !== 'Free' || price[3] !== 'Free' || price[4] !== '-') throw unavailable();
  const paragraphs = (text: string) => text.split(/\n\s*\n|\n(?=- )/).map(normalize).filter(Boolean);
  const offer = unique(paragraphs(pricing).filter(part => part.startsWith(`- ${endpoint[0]} is `)));
  const privacySection = section(document, 'Privacy');
  const privacy = paragraphs(privacySection);
  const exception = unique(privacy.filter(part => part.startsWith(`- ${endpoint[0]}:`)));
  const introduction = privacy[0];
  if (!introduction || introduction.startsWith('-') || !offer.includes('limited time')) throw unavailable();
  const globalTerms = privacy.filter(part => !part.startsWith('-') && part !== '---');
  const terms = [...globalTerms, exception, offer].join('\n\n');
  // Hash the whole privacy section: a new global rule or a changed exception
  // must never retain an old acceptance merely because our selected excerpt matched.
  const revision = createHash('sha256').update('zen-evidence-v2\n').update(normalize(privacySection)).update('\n').update(offer).digest('hex');
  const limits = model.limit && typeof model.limit === 'object' ? object(model.limit) : {};
  const contextLength = typeof limits.context === 'number' && Number.isSafeInteger(limits.context) && limits.context > 0 ? limits.context : 0;
  return {
    metadata: { id: zenChoice.id, name: zenChoice.name, observedAt, modalities: ['text'], intelligence: null,
      endpoints: [{ provider: 'zen', name: 'OpenCode Zen', price: { input: 0, output: 0, baseFree: true, other: { cache_read: 0 } }, parameters: model.tool_call === true ? ['tools'] : [], contextLength }] },
    policy: { revision, text: terms, observedAt, source: 'https://opencode.ai/docs/en/zen/#privacy' },
  };
}
export class ZenCatalog {
  private evidence?: ReturnType<typeof parseZenEvidence>;
  private error?: string;
  private refreshing?: Promise<void>;
  constructor(private readonly transport: typeof fetch = fetch) {}
  read(): ModelMetadata {
    return structuredClone({ ...(this.evidence?.metadata ?? { id: zenChoice.id, name: zenChoice.name, observedAt: '', modalities: [], endpoints: [], intelligence: null }), ...(this.error ? { error: this.error } : {}) });
  }
  policy(): ZenPolicy | null { return this.error ? null : structuredClone(this.evidence?.policy ?? null); }
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.load().finally(() => { this.refreshing = undefined; }); return this.refreshing;
  }
  private async load() {
    try {
      const responses = await Promise.all(Object.values(zenSources).map(url => this.transport(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })));
      if (responses.some(response => !response.ok)) throw unavailable();
      const [catalog, metadata, documentation] = responses;
      this.evidence = parseZenEvidence(await catalog!.json(), await metadata!.json(), await documentation!.text()); this.error = undefined;
    } catch { this.error = unavailable().message; }
  }
  async admit(acceptedPolicy: string | undefined, capabilities: { tools: boolean; images: boolean }) {
    await this.refresh();
    if (this.error || !this.evidence || Date.now() - Date.parse(this.evidence.metadata.observedAt) > 15 * 60_000) throw unavailable();
    if (acceptedPolicy !== this.evidence.policy.revision) throw new ModelError('data_policy', 'Review Zen’s data use in model settings before sending context.');
    if (capabilities.images || capabilities.tools && !this.evidence.metadata.endpoints[0]?.parameters.includes('tools')) throw new ModelError('capability_unavailable', 'This Zen route has not been enabled for that input.');
    return structuredClone(this.evidence);
  }
}
