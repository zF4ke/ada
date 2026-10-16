import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

declare const __ADA_BUILD__: { commit: string; sourceHash: string };
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const percentile = (values: number[], fraction: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))]!;

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada text projection benchmark ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  let persistence: Persistence | undefined;
  try {
    const seed = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Synthetic searchable source. '.repeat(14) } });
    const body = seed.content.kind === 'source' ? seed.content.text : '', digest = hash(body), at = new Date().toISOString();
    const payload = db.prepare("INSERT INTO payload VALUES(?,'text/plain',?,NULL,?,?,NULL)"), record = db.prepare("INSERT INTO knowledge_record VALUES(?,'source',?,NULL)");
    const revision = db.prepare(`INSERT INTO knowledge_revision(revision_id,record_id,revision_number,change_sequence,content_payload_id,origin_kind,status,recorded_at)
      VALUES(?,?,1,1,?,'owner','current',?)`), change = db.prepare('INSERT INTO knowledge_change_record VALUES(1,?,?)');
    const seedStarted = performance.now();
    // Match a canonical snapshot merge: 100,000 complete sources share one change sequence.
    db.transaction(() => {
      for (let index = 1; index < 100_000; index++) {
        const id = randomUUID(), rev = randomUUID(), content = randomUUID();
        payload.run(content, body, digest, Buffer.byteLength(body)); record.run(id, rev); revision.run(rev, id, content, at); change.run(id, rev);
      }
    })();
    const seedingMs = performance.now() - seedStarted;
    const reset = () => db.transaction(() => { db.prepare('DELETE FROM knowledge_search_record').run(); db.prepare('DELETE FROM knowledge_text_sweep').run(); db.prepare('UPDATE knowledge_search_state SET coverage_sequence=0').run(); })();
    const legacyStart = performance.now();
    db.transaction(() => {
      const changed = db.prepare('SELECT DISTINCT record_id AS id FROM knowledge_change_record WHERE change_sequence>0 AND change_sequence<=1').all() as { id: string }[];
      const insert = db.prepare('INSERT INTO knowledge_search_record VALUES(?,?,?,?)');
      for (const { id } of changed) {
        const value = store.knowledge.inspect(id)!;
        assert.equal(value.content.kind, 'source');
        if (value.content.kind === 'source') insert.run(id, value.revisionId, value.content.text, hash(value.content.text));
      }
      db.prepare('UPDATE knowledge_search_state SET coverage_sequence=1').run();
    })();
    const legacyBlockingMs = performance.now() - legacyStart;
    reset();
    const pageTimes: number[] = [];
    let complete = false;
    const pagedStart = performance.now();
    while (!complete) {
      const started = performance.now(), page = store.search.synchronizePage(); pageTimes.push(performance.now() - started); complete = page.complete;
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    const pagedTotalMs = performance.now() - pagedStart;
    assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 100_000);
    reset();
    persistence = new Persistence(path); await persistence.ready;
    const taskId = randomUUID(), [task] = await persistence.work('apply', { commandId: randomUUID(), kind: 'start', taskId, goal: 'Measure control responsiveness.', model: 'fixture' });
    const controlTimes: number[] = [];
    let settled = false;
    const workerStart = performance.now(), drain = persistence.search('synchronize').finally(() => { settled = true; });
    const firstStatusStart = performance.now(); await persistence.eventSequence(); const firstStatusMs = performance.now() - firstStatusStart;
    assert.equal(settled, false);
    const stopStart = performance.now(); await persistence.work('apply', { commandId: randomUUID(), kind: 'stop', taskId, revision: task!.revision }); const stopMs = performance.now() - stopStart;
    assert.equal(settled, false);
    while (!settled) { const start = performance.now(); await persistence.eventSequence(); controlTimes.push(performance.now() - start); }
    await drain;
    const workerTotalMs = performance.now() - workerStart;
    const maximumBody = 'fullbody '.repeat(444_443).slice(0, 3_999_980) + ' retainedtail';
    await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: maximumBody } });
    const maximumStart = performance.now(); const maximumPage = await persistence.search('synchronizePage'); const maximumBodyPageMs = performance.now() - maximumStart;
    assert.equal(maximumPage.processed, 1);
    const result = { build: __ADA_BUILD__, node: process.version, records: 100_000, sourceBytes: Buffer.byteLength(body), seedingMs,
      legacyBlockingMs, pagedTotalMs, pages: pageTimes.length, pageMedianMs: percentile(pageTimes, .5), pageP95Ms: percentile(pageTimes, .95), pageMaximumMs: Math.max(...pageTimes),
      workerTotalMs, firstStatusMs, stopMs, statusRequests: controlTimes.length, statusP95Ms: percentile(controlTimes, .95), statusMaximumMs: Math.max(...controlTimes),
      maximumBodyBytes: Buffer.byteLength(maximumBody), maximumBodyPageMs,
      limits: 'A page targets 8 ms with at most 128 records or 512 KiB. A single canonical source is indivisible, up to four million UTF-16 code units. The timing target is not a hard deadline.' };
    await mkdir('artifacts', { recursive: true }); await writeFile('artifacts/text-projection-100000.json', JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await persistence?.close(); db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('Ada text projection benchmark ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
