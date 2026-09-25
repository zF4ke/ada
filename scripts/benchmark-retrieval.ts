import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ConversationStore } from '../apps/server/src/store.ts';
declare const __ADA_BUILD__: { commit: string; sourceHash: string };

async function main() {
  const samples: { records: number; inspectMedianMs: number; synchronizationMs: number; queryMs: number }[] = [];
  for (const records of [100, 1000]) {
    const directory = await mkdtemp(join(tmpdir(), 'Ada retrieval benchmark ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
    try {
      let first: string | undefined;
      for (let index = 0; index < records; index++) {
        const record = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: `Synthetic report ${index}.` } });
        first ??= record.recordId;
      }
      const measurements = [];
      for (let batch = 0; batch < 5; batch++) {
        const start = performance.now();
        for (let repeat = 0; repeat < 50; repeat++) store.knowledge.inspect(first!);
        measurements.push((performance.now() - start) / 50);
      }
      let start = performance.now(); store.search.synchronize(); const synchronizationMs = performance.now() - start;
      start = performance.now(); store.search.query({ text: 'report' }); const queryMs = performance.now() - start;
      const sample = { records, inspectMedianMs: measurements.sort((a, b) => a - b)[2]!, synchronizationMs, queryMs };
      samples.push(sample); console.log(JSON.stringify(sample));
    } finally { store.close(); }
  }
  const result = { build: __ADA_BUILD__, samples, inspectionScaling: samples[1]!.inspectMedianMs / samples[0]!.inspectMedianMs,
    meaning: 'Inspection reads the same independent source while unrelated record count increases tenfold. Timings are diagnostic measurements, not a UI latency guarantee.' };
  await mkdir('tmp/evaluations', { recursive: true });
  const path = resolve('tmp/evaluations', `retrieval-${randomUUID()}.json`); await writeFile(path, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ path, inspectionScaling: result.inspectionScaling }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
