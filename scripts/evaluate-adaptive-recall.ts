import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { ConversationStore } from '../apps/server/src/store.ts';
import { AdaptiveRecall, recallPolicy } from '../apps/server/src/knowledge/recall.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { KnowledgeCandidate, RecallRef } from '../packages/protocol/src/retrieval.ts';
import { knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';

async function main() {
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const key = (ref: RecallRef) => `${ref.recordId}:${ref.revisionId}`;
const output = resolve(process.argv[2] ?? 'artifacts/adaptive-recall-evaluation.json');
const frozen = { seeds: [17, 29, 43, 61, 83], inputTokens: 8000, hydratedBytes: 2_000_000, candidateLimit: 128, queries: 12, rounds: 4 };
const rows: { seed: number; variant: string; required: number; found: number; recall: number; inputTokens: number; preparedBytes: number; hydratedBytes: number; queries: number; elapsedMs: number; maintenanceBytes: number }[] = [];
function id(seed: number, name: string) { const h = createHash('sha256').update(`${seed}:${name}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; }
const facets = [{ id: 'reader', query: 'reader typography' }, { id: 'memory', query: 'retention corrections' }, { id: 'models', query: 'routing inference' },
  { id: 'sync', query: 'offline reconciliation' }, { id: 'screen', query: 'background controls' }];
for (const seed of frozen.seeds) {
  const dir = await mkdtemp(join(tmpdir(), 'Ada recall evaluation ')), store = new ConversationStore(join(dir, 'ada.sqlite'));
  const adapter = {
    search: async (method: keyof ConversationStore['search'], ...args: unknown[]) => Reflect.apply(store.search[method], store.search, args),
    recall: async (method: keyof ConversationStore['recall'], ...args: unknown[]) => Reflect.apply(store.recall[method], store.recall, args),
  } as Pick<Persistence, 'search' | 'recall'>;
  try {
    const capture = (name: string, text: string, occurredAt = '2019-05-01T12:00:00Z') => store.knowledge.capture({ id: id(seed, name), causeId: randomUUID(),
      source: { kind: 'source', origin: 'owner', text, occurredAt } });
    const required: RecallRef[] = [];
    for (const facet of facets) {
      const record = capture(facet.id, `Ada ${facet.query}. The owner requested a change for the ${facet.id} topic in session ${seed}. ` +
        'Keep the stated conditions and distinguish the original request from its interpretation. '.repeat(3));
      required.push(record);
    }
    const correction = capture('correction', 'Reader typography has a tablet exception. Keep desktop serif and use sans-serif only on the tablet.', '2026-09-03T12:00:00Z');
    const original = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: id(seed, 'reader-statement'), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'preference', text: 'Reader typography uses serif.', uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'inferred', description: 'The desktop reader.', entities: [] } },
      links: [{ role: 'derived_from', recordId: required[0]!.recordId, revisionId: required[0]!.revisionId }] }] })[0]!;
    const qualified = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: id(seed, 'tablet-statement'), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'preference', text: 'Tablet reader typography uses sans-serif only.', uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'inferred', description: 'The tablet reader only.', entities: [] } },
      links: [{ role: 'derived_from', recordId: correction.recordId, revisionId: correction.revisionId }, { role: 'qualifies', recordId: original.recordId, revisionId: original.revisionId }] }] })[0]!;
    required.push(correction, original, qualified);
    for (let n = 0; n < 120; n++) capture(`distractor-${n}`, `Ada change request ${n + seed}.`);
    const duplicate = capture('duplicate-origin', 'Ada change request repeated in copied summaries.');
    store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: Array.from({ length: 24 }, (_, n) => ({ recordId: id(seed, `duplicate-${n}`), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement' as const, mode: 'inference' as const, text: `Ada change request repeated summary ${n}.`, uncertainty: 'tentative' as const,
        scope: { mode: 'unknown' as const, basis: 'inferred' as const, description: '', entities: [] } }, links: [{ role: 'derived_from' as const, recordId: duplicate.recordId, revisionId: duplicate.revisionId }] })) });
    store.search.synchronize();
    const expected = new Set(required.map(key));
    for (const variant of ['baseline', 'adaptive', 'adaptive-with-briefs', 'evidence-oracle']) {
      const started = performance.now();
      let candidates: KnowledgeCandidate[] = [], hydratedBytes = 0, queries = 0, maintenanceBytes = 0, maintenancePreparedBytes = 0;
      if (variant === 'baseline') {
        const result = store.search.query({ text: 'What changes have I requested for Ada?', hydrationBudgetBytes: frozen.hydratedBytes });
        let tokens = 0;
        for (const candidate of [...result.guidance, ...result.candidates]) {
          const size = Math.ceil(bytes(knowledgeForModel(candidate)) / 4);
          if (tokens + size <= frozen.inputTokens) { candidates.push(candidate); tokens += size; }
        }
        hydratedBytes = result.coverage.hydratedBytes ?? 0; queries = 1;
      } else if (variant === 'evidence-oracle') {
        const result = store.search.query({ text: '', directIds: required.map(item => item.recordId), hydrationBudgetBytes: frozen.hydratedBytes });
        candidates = [...result.guidance, ...result.candidates]; hydratedBytes = result.coverage.hydratedBytes ?? 0; queries = 1;
      } else {
        const recall = new AdaptiveRecall(adapter);
        const request = { question: 'What changes have I requested for Ada?', scope: {}, facets,
          budget: { ...recallPolicy.expanded, maximumInputTokens: frozen.inputTokens, maximumHydratedBytes: frozen.hydratedBytes, maximumCandidates: frozen.candidateLimit, maximumQueries: frozen.queries, maximumRounds: frozen.rounds },
          ...(variant === 'adaptive-with-briefs' ? { useBriefs: true, topic: 'Ada requested changes' } : {}) };
        if (variant === 'adaptive-with-briefs') {
          const maintained = await recall.prepare(request, new AbortController().signal);
          maintenanceBytes = bytes(store.recall.briefs(request.topic!));
          maintenancePreparedBytes = bytes(knowledgeForModel([...maintained.guidance, ...maintained.candidates]));
          hydratedBytes += maintained.recall!.spent.hydratedBytes; queries += maintained.recall!.spent.queries;
          assertRequired(maintained.recall!.evidence, expected, 'brief maintenance input');
        }
        const result = await recall.prepare(request, new AbortController().signal);
        candidates = [...result.guidance, ...result.candidates]; hydratedBytes += result.recall!.spent.hydratedBytes; queries += result.recall!.spent.queries;
      }
      const found = new Set(candidates.map(item => key(item.record))), hits = [...expected].filter(item => found.has(item)).length;
      const preparedBytes = bytes(knowledgeForModel(candidates)) + maintenancePreparedBytes;
      rows.push({ seed, variant, required: expected.size, found: hits, recall: hits / expected.size, inputTokens: Math.ceil(preparedBytes / 4), preparedBytes,
        hydratedBytes, queries, elapsedMs: performance.now() - started, maintenanceBytes });
    }
  } finally {
    store.close(); if (dirname(resolve(dir)) !== resolve(tmpdir()) || !basename(dir).startsWith('Ada recall evaluation ')) throw new Error('Unexpected fixture path.');
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function assertRequired(refs: RecallRef[], expected: Set<string>, stage: string) { if ([...expected].some(item => !refs.some(ref => key(ref) === item))) throw new Error(`Required fixture evidence missing during ${stage}.`); }
const summary = [...new Set(rows.map(row => row.variant))].map(variant => {
  const values = rows.filter(row => row.variant === variant), latency = values.map(row => row.elapsedMs).sort((a, b) => a - b);
  const mean = (field: 'recall' | 'inputTokens' | 'hydratedBytes' | 'queries' | 'maintenanceBytes') => values.reduce((sum, row) => sum + row[field], 0) / values.length;
  return { variant, requiredEvidenceRecall: mean('recall'), meanInputTokens: mean('inputTokens'), meanHydratedBytes: mean('hydratedBytes'), meanQueries: mean('queries'),
    p50Ms: latency[Math.floor(latency.length * .5)], p95Ms: latency[Math.min(latency.length - 1, Math.floor(latency.length * .95))], meanMaintenanceBytes: mean('maintenanceBytes') };
});
const report = { evaluatedAt: new Date().toISOString(), frozen,
  scope: 'Synthetic retrieval-only comparison. No actor model, embedding provider, local inference or owner database was used. The evidence oracle tests retrieval availability, not answer reasoning.',
  limitations: ['Facet requests are fixed evaluator inputs, so this does not measure an actor choosing good facets.', 'Lexical fallback is intentional and identical for all variants. Semantic outages and recovery have separate protocol tests.',
    'Reported tokens use UTF-8 bytes divided by four and exclude provider billing. They are estimates, not measured model usage.', 'Five seeded distractor histories are a regression benchmark, not a population estimate. Brief maintenance retrieval, delivered input and elapsed time are included in the brief variant totals.'],
  summary, rows, defaultBriefPolicy: 'Off. Exact-passage navigation briefs add maintenance and have not established a better total quality/cost tradeoff than direct facet retrieval.' };
await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify({ output, summary }, null, 2) + '\n');

}
main().catch(error => { console.error(error); process.exitCode = 1; });
