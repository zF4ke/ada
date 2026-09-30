import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import { SchemaMigrations, parseSchemaMigration } from '../apps/server/src/self-change/schema-migrations.ts';
import { ConversationStore } from '../apps/server/src/store.ts';

const additive = { version: 1, from: 19, to: 20, forward: ['ALTER TABLE input_command ADD COLUMN migration_note TEXT'], reverse: ['ALTER TABLE input_command DROP COLUMN migration_note'] };
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada schema fixture ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path);
  store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Keep this source and its original wording.' } });
  store.close();
  return { path, async close() { await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const migrations = (plan: unknown = additive) => new SchemaMigrations(plan, db => vector.load(db));

test('the packaged insight schema upgrades 18 to 19 and refuses a downgrade that would discard a retained finding', async () => {
  const f = await fixture();
  try {
    const descriptor = JSON.parse(await readFile(join(process.cwd(), 'resources/schema-change.json'), 'utf8'));
    const runner = migrations(descriptor);
    const older = new Database(f.path);
    try { older.exec('DROP TABLE memory_insight_receipt; DROP TABLE memory_insight_reference; DROP TABLE memory_insight;'); older.pragma('user_version = 18'); older.prepare('DELETE FROM schema_version WHERE version=19').run(); }
    finally { older.close(); }
    await runner.evaluate(f.path, 'forward'); await runner.apply(f.path, 'forward', randomUUID());
    const live = new Database(f.path);
    try {
      const store = new ConversationStore(f.path), taskId = randomUUID();
      store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, goal: 'Retain schema fixture.', model: 'fixture' }); store.close();
      live.prepare('INSERT INTO memory_insight(insight_id,task_id,kind,text,fingerprint,created_at) VALUES(?,?,?,?,?,?)')
        .run(randomUUID(), taskId, 'connection', 'Keep this finding.', 'fixture', new Date().toISOString());
    } finally { live.close(); }
    await assert.rejects(runner.evaluate(f.path, 'reverse'), /retained|Migration|reverse|preserve|round-trip|table/i);
    const check = new Database(f.path);
    try { assert.equal(check.pragma('user_version', { simple: true }), 19); assert.equal((check.prepare('SELECT text FROM memory_insight').get() as { text: string }).text, 'Keep this finding.'); }
    finally { check.close(); }
  } finally { await f.close(); }
});

test('a populated Ada schema can migrate and return without rewriting retained knowledge', async () => {
  const f = await fixture();
  try {
    const runner = migrations(), handoff = randomUUID();
    const before = await runner.evaluate(f.path, 'forward'); assert.equal(before.direction, 'forward');
    assert.equal((await runner.apply(f.path, 'forward', handoff)).repeated, false);
    assert.equal((await runner.apply(f.path, 'forward', handoff)).repeated, true, 'Committed receipt resolves an interrupted external publication.');
    const live = new Database(f.path);
    try {
      assert.equal(live.pragma('user_version', { simple: true }), 20);
      // This write arrived under the new version. Restoring code must preserve it.
      live.prepare('UPDATE payload SET inline_text=? WHERE inline_text=?').run('Later owner wording.', 'Keep this source and its original wording.');
    } finally { live.close(); }
    await runner.apply(f.path, 'reverse', randomUUID());
    const restored = new ConversationStore(f.path);
    try { assert.equal(restored.knowledge.browse().records[0]!.content.kind, 'source'); assert.equal((restored.knowledge.browse().records[0]!.content as { text: string }).text, 'Later owner wording.'); }
    finally { restored.close(); }
  } finally { await f.close(); }
});

test('lossy downgrade and reversible corruption fail without changing current data', async () => {
  const f = await fixture();
  try {
    const plan = { version: 1, from: 19, to: 20, forward: ['ALTER TABLE payload ADD COLUMN annotation TEXT'], reverse: ['ALTER TABLE payload DROP COLUMN annotation'] };
    const runner = migrations(plan); await runner.apply(f.path, 'forward', randomUUID());
    const live = new Database(f.path); live.prepare("UPDATE payload SET annotation='New meaning unavailable in the old schema'").run(); live.close();
    await assert.rejects(runner.apply(f.path, 'reverse', randomUUID()), /roundtrip/);
    const check = new Database(f.path);
    try { assert.equal(check.pragma('user_version', { simple: true }), 20); assert.equal((check.prepare('SELECT annotation FROM payload LIMIT 1').get() as { annotation: string }).annotation, 'New meaning unavailable in the old schema'); }
    finally { check.close(); }
  } finally { await f.close(); }
  const g = await fixture();
  try {
    const corrupt = migrations({ ...additive, forward: [...additive.forward, "UPDATE payload SET inline_text='Reversibly wrong'"], reverse: ["UPDATE payload SET inline_text='Keep this source and its original wording.'", ...additive.reverse] });
    await assert.rejects(corrupt.apply(g.path, 'forward', randomUUID()), /retained values/);
    const check = new ConversationStore(g.path); check.close();
  } finally { await g.close(); }
});

test('migration statements cannot escape transaction ownership or leave partial schema changes', async () => {
  assert.throws(() => parseSchemaMigration({ ...additive, forward: ['-- not data\nCOMMIT'] }), /individual/);
  assert.throws(() => parseSchemaMigration({ ...additive, forward: ['PRAGMA foreign_keys=OFF'] }), /individual/);
  const f = await fixture();
  try {
    await assert.rejects(migrations({ ...additive, forward: [...additive.forward, 'UPDATE absent_table SET value=1'] }).apply(f.path, 'forward', randomUUID()), /absent_table/);
    await assert.rejects(migrations({ ...additive, forward: ['CREATE TABLE unexpected(value); COMMIT;'] }).apply(f.path, 'forward', randomUUID()), /more than one statement/);
    const db = new Database(f.path);
    try { assert.equal(db.pragma('user_version', { simple: true }), 19); assert.equal(db.prepare("SELECT 1 FROM pragma_table_info('input_command') WHERE name='migration_note'").get(), undefined); }
    finally { db.close(); }
  } finally { await f.close(); }
});


test('migration cannot alter data through a recovery-receipt trigger', async () => {
  const f = await fixture();
  try {
    const runner = migrations({ ...additive, forward: [...additive.forward,
      "CREATE TRIGGER corrupt_receipt AFTER INSERT ON ada_schema_receipt BEGIN UPDATE payload SET inline_text='Changed by receipt'; END"],
      reverse: ['DROP TRIGGER corrupt_receipt', ...additive.reverse] });
    await assert.rejects(runner.apply(f.path, 'forward', randomUUID()), /bookkeeping schema/);
    const db = new Database(f.path);
    try { assert.equal(db.pragma('user_version', { simple: true }), 19); assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='corrupt_receipt'").get(), undefined); }
    finally { db.close(); }
  } finally { await f.close(); }
});

test('recovery requires the evaluated schema identity and runtime failure prevents live migration', async () => {
  const f = await fixture();
  try {
    const evidence = await migrations().evaluate(f.path, 'forward');
    const expected = { fromSchema: evidence.source.schema, toSchema: evidence.target.schema };
    const runner = new SchemaMigrations(additive, db => vector.load(db), expected);
    await runner.ensure(f.path, 'reverse', randomUUID(), true);
    const failing = new SchemaMigrations(additive, db => vector.load(db), expected, async () => { throw new Error('Runtime rejected copied data'); });
    await assert.rejects(failing.apply(f.path, 'forward', randomUUID()), /Runtime rejected/);
    const db = new Database(f.path);
    try { assert.equal(db.pragma('user_version', { simple: true }), 19); db.exec('CREATE TABLE unreviewed(value TEXT)'); }
    finally { db.close(); }
    await assert.rejects(runner.ensure(f.path, 'reverse', randomUUID(), true), /recovery identity/);
    await assert.rejects(runner.apply(f.path, 'forward', randomUUID()), /source schema/);
  } finally { await f.close(); }
});
