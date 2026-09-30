import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { SemanticIndex } from '../apps/server/src/knowledge/indexer.ts';
import { segmentText } from '../apps/server/src/knowledge/segments.ts';
import { knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';
import { retrievalPolicy } from '../apps/server/src/knowledge/search.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

declare const __ADA_BUILD__: unknown;
async function main() {
  if (!process.argv.includes('--live')) throw new Error('Pass --live to run paid isolated embedding requests with the existing owner account.');
  const owner = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Ada') : undefined;
  if (!owner) throw new Error('The owner credential directory is unavailable.');
  const root = resolve('tmp/evaluations', `memory-embedding-${randomUUID()}`); await mkdir(root, { recursive: true });
  const generation = randomUUID(), persistence = new Persistence(join(root, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: 'codex/gpt-6.1-sol', routes: [{ model: 'codex/gpt-6.1-sol', providers: ['codex'], charging: 'subscription' }],
    embedding: { model: 'openai/text-embedding-3-small', dimensions: 1536, providers: ['openai'], generation } });
  const credentials = new ModelCredentials(owner), models = new ModelService(persistence, root, undefined, undefined, credentials), index = new SemanticIndex(persistence, models);
  const attempts: string[] = [], started = performance.now(), results: unknown[] = [];
  try {
    await models.initialize();
    const nonce = randomUUID().slice(0, 8), padding = Array.from({ length: 100 }, (_, number) => `Archive shelf ${number}. ${'The archive contains ordinary catalog observations. '.repeat(8)}`).join('\n\n');
    const specimens = [
      { name: 'rare qualified shipping', text: `${padding}\n\nFor Project ${nonce}, packages may travel by air.\n\nLithium batteries must travel by road even if air is faster.\n\n${padding}`, query: `How should a rechargeable power cell be transported for Project ${nonce}?`, passage: 'Lithium batteries must travel by road' },
      { name: 'conditional reading preference', text: `I enjoy spoken books while commuting. For mathematical proofs I need the printed equations and I prefer reading on paper.`, query: 'What format does the owner prefer when studying a theorem?', passage: 'For mathematical proofs' },
      { name: 'uncertain transfer', text: `A browser cache improvement worked on the desktop. It has not been measured on the low-memory laptop and its benefit there is unknown.`, query: 'Can the same optimization be assumed helpful on a smaller notebook?', passage: 'benefit there is unknown' },
    ];
    const relevant: KnowledgeRevision[] = [];
    for (const specimen of specimens) relevant.push(await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: specimen.text } }));
    for (let number = 0; number < 97; number++) await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import',
      text: `Background ${number}. ${['Cooking temperatures and bread recipes.', 'Historical architecture and paintings.', 'A travel diary about outdoor parks.', 'A music rehearsal schedule.'][number % 4]}` } });
    let indexingRequests = 0, segments = 0;
    for (;;) {
      const plan = await persistence.indexing('plan', generation);
      if (plan.batch) {
        const batch = await persistence.indexing('begin', plan.batch.id); attempts.push(batch.id); indexingRequests++;
        const embedded = await models.embed(batch.id, batch.input, AbortSignal.timeout(120_000), generation);
        segments += embedded.vectors.length; await persistence.indexing('finish', batch.id, embedded.generation, embedded.vectors);
      } else { for (const source of plan.sources ?? []) await persistence.indexing('project', generation, source.revisionId, source.hash, segmentText(source.body)); if (!plan.more) break; }
    }
    const indexingMs = performance.now() - started;
    for (const [number, specimen] of specimens.entries()) {
      const queryStart = performance.now(), query = await index.query({ text: specimen.query, policy: { ...retrievalPolicy, lexical: 5, semantic: 5, related: 4 } }, AbortSignal.timeout(120_000));
      const found = await persistence.search('query', query), candidates = [...found.guidance, ...found.candidates], selected = candidates.find(candidate => candidate.record.recordId === relevant[number]!.recordId);
      const projected = knowledgeForModel(found);
      results.push({ name: specimen.name, found: Boolean(selected), passageRecall: Boolean(selected?.passages?.some(passage => passage.text.includes(specimen.passage))),
        candidateCount: candidates.length, elapsedMs: performance.now() - queryStart, contextBytes: Buffer.byteLength(JSON.stringify(projected)), coverage: found.coverage });
    }
    const recordedAttempts = await Promise.all(attempts.map(attempt => persistence.modelAttempt(attempt)));
    const result = { build: __ADA_BUILD__, records: 100, generation, model: 'openai/text-embedding-3-small', dimensions: 1536, indexingRequests, segments, indexingMs, results,
      indexingUsage: recordedAttempts.map(attempt => ({ id: attempt?.id, status: attempt?.status, usage: attempt?.usage })),
      limits: 'Fresh authored retrieval probes and actual provider embeddings. Passage recall is measured separately from final acting-model behavior. Query embedding usage remains in the isolated database; unknown costs are not treated as zero.' };
    await writeFile(join(root, 'results.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ root, ...result }));
    if (results.some(result => !(result as { found: boolean; passageRecall: boolean }).found || !(result as { passageRecall: boolean }).passageRecall)) process.exitCode = 1;
  } finally { await index.close(); await models.close(); await persistence.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Embedding evaluation failed.'); process.exitCode = 1; });
