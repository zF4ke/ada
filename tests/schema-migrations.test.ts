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
import { currentStorageSchema } from '../packages/protocol/src/storage-schema.ts';
import { createDataKey, forgetDataKey } from '../packages/security/src/data-key.ts';
import { openDatabase, ordinaryDatabase } from '../apps/server/src/security/database.ts';

const additive = { version: 1, from: currentStorageSchema, to: currentStorageSchema + 1, forward: ['ALTER TABLE input_command ADD COLUMN migration_note TEXT'], reverse: ['ALTER TABLE input_command DROP COLUMN migration_note'] };
async function fixture(encrypted = false) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada schema fixture ')), path = join(directory, 'ada.sqlite');
  if (encrypted) { const key = await createDataKey(directory); key.fill(0); }
  const store = new ConversationStore(path);
  store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Keep this source and its original wording.' } });
  store.close();
  return { path, async close() { forgetDataKey(directory); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const migrations = (plan: unknown = additive) => new SchemaMigrations(plan, db => vector.load(db));

async function contextMigration() {
  return JSON.parse(await readFile('tests/fixtures/schema-change-23.json', 'utf8'));
}

async function rewindToContextSchema(db: Database.Database) {
  const current = JSON.parse(await readFile('resources/schema-change.json', 'utf8'));
  assert.equal(current.from, 23);
  assert.equal(current.to, currentStorageSchema);
  db.exec(current.reverse.join(';'));
  db.pragma('user_version = 23');
  db.prepare('DELETE FROM schema_version WHERE version>23').run();
}

test('encrypted schema evaluation and reversal preserve canonical evidence without a plaintext temporary copy', { skip: process.platform !== 'win32' }, async () => {
  const f = await fixture(true);
  try {
    const runner = migrations();
    await runner.evaluate(f.path, 'forward'); await runner.apply(f.path, 'forward', randomUUID());
    await runner.evaluate(f.path, 'reverse'); await runner.apply(f.path, 'reverse', randomUUID());
    assert.equal(ordinaryDatabase(f.path), false);
    assert.equal((await readFile(f.path)).includes(Buffer.from('Keep this source and its original wording.')), false);
    const db = openDatabase(f.path, { readonly: true });
    try { assert.equal(db.pragma('user_version', { simple: true }), currentStorageSchema); assert.equal(db.prepare('SELECT count(*) n FROM knowledge_record').get() && (db.prepare('SELECT count(*) n FROM knowledge_record').get() as { n: number }).n, 1); }
    finally { db.close(); }
  } finally { await f.close(); }
});

test('packaged memory indexes upgrade schema 20 reversibly and retain canonical evidence', async () => {
  const f = await fixture();
  try {
    const descriptor = { version: 1, from: 20, to: 21,
      forward: (await readFile('apps/server/src/migration-21.sql', 'utf8')).split(';').map(sql => sql.trim()).filter(Boolean),
      reverse: ['DROP INDEX knowledge_record_live_statement', 'DROP INDEX knowledge_review_decision_cause', 'DROP INDEX knowledge_review_revision', 'DROP INDEX knowledge_link_target_revision'] };
    const older = new Database(f.path);
    try {
      await rewindToContextSchema(older);
      const context = await contextMigration();
      older.exec(context.reverse.join(';'));
      older.exec('DROP TABLE knowledge_text_sweep'); older.exec(descriptor.reverse.join(';'));
      older.pragma('user_version = 20'); older.prepare('DELETE FROM schema_version WHERE version>=21').run();
    } finally { older.close(); }
    const runner = migrations(descriptor);
    await runner.evaluate(f.path, 'forward'); await runner.apply(f.path, 'forward', randomUUID());
    await runner.evaluate(f.path, 'reverse'); await runner.apply(f.path, 'reverse', randomUUID());
    const upgraded = new ConversationStore(f.path);
    try { assert.equal((upgraded.knowledge.browse().records[0]!.content as { text: string }).text, 'Keep this source and its original wording.'); }
    finally { upgraded.close(); }
    const check = new Database(f.path);
    try {
      assert.equal(check.pragma('user_version', { simple: true }), currentStorageSchema);
      const indexes = check.prepare(`SELECT count(*) AS n FROM sqlite_schema WHERE type='index'
        AND name IN ('knowledge_link_target_revision','knowledge_review_revision','knowledge_review_decision_cause','knowledge_record_live_statement')`).get() as { n: number };
      assert.equal(indexes.n, 4);
    } finally { check.close(); }
  } finally { await f.close(); }
});

test('packaged context storage upgrades schema 22 and refuses to discard retained blocks on downgrade', async () => {
  const f = await fixture();
  try {
    const descriptor = await contextMigration();
    const older = new Database(f.path);
    try {
      await rewindToContextSchema(older);
      older.exec(descriptor.reverse.join(';')); older.pragma('user_version = 22');
      older.prepare('DELETE FROM schema_version WHERE version>22').run();
    } finally { older.close(); }
    const runner = migrations(descriptor);
    await runner.evaluate(f.path, 'forward'); await runner.apply(f.path, 'forward', randomUUID());
    await runner.evaluate(f.path, 'reverse'); await runner.apply(f.path, 'reverse', randomUUID());
    const upgraded = new ConversationStore(f.path);
    try { assert.equal((upgraded.knowledge.browse().records[0]!.content as { text: string }).text, 'Keep this source and its original wording.'); }
    finally { upgraded.close(); }
    const check = new Database(f.path);
    try {
      assert.equal(check.pragma('user_version', { simple: true }), currentStorageSchema);
      check.prepare('INSERT INTO context_chunk VALUES(?,?,?)').run('fixture-block',7,Buffer.from('fixture'));
    }
    finally { check.close(); }
    await assert.rejects(runner.evaluate(f.path, 'reverse'), /roundtrip|retained|schema/);
  } finally { await f.close(); }
});

test('recall schema upgrades 23 without rewriting originals and refuses to discard retained receipts', async () => {
  const f = await fixture();
  try {
    const descriptor = JSON.parse(await readFile('resources/schema-change.json', 'utf8'));
    const older = new Database(f.path);
    try { await rewindToContextSchema(older); } finally { older.close(); }
    const runner = migrations(descriptor);
    await runner.evaluate(f.path, 'forward');
    await runner.apply(f.path, 'forward', randomUUID());
    await runner.evaluate(f.path, 'reverse');
    const live = new ConversationStore(f.path);
    try {
      assert.equal((live.knowledge.browse().records[0]!.content as { text: string }).text, 'Keep this source and its original wording.');
    } finally { live.close(); }
    const receipt = new Database(f.path);
    try {
      receipt.prepare('INSERT INTO recall_receipt(receipt_id,value,created_at) VALUES(?,?,?)')
        .run('retained-recall', JSON.stringify({ evidence: [], facets: [] }), '2026-10-24T00:00:00Z');
    } finally { receipt.close(); }
    await assert.rejects(runner.evaluate(f.path, 'reverse'), /roundtrip|retained|schema/);
    const check = new Database(f.path, { readonly: true });
    try {
      assert.equal(check.pragma('user_version', { simple: true }), currentStorageSchema);
      assert.equal((check.prepare('SELECT receipt_id FROM recall_receipt').get() as { receipt_id: string }).receipt_id, 'retained-recall');
    } finally { check.close(); }
  } finally { await f.close(); }
});

test('review policy upgrades 19 to 20 and refuses to discard configured cadence or review visits', async () => {
  const f = await fixture();
  try {
    const descriptor = { version: 1, from: 19, to: 20,
      forward: (await readFile('apps/server/src/migration-20.sql', 'utf8')).split(';').map(sql => sql.trim()).filter(Boolean),
      reverse: ['DROP INDEX input_command_pending', 'DROP TABLE memory_review_visit', 'DROP TABLE memory_review_policy'] };
    const runner = migrations(descriptor);
    const older = new Database(f.path);
    try {
      older.exec('DROP INDEX knowledge_link_target_revision; DROP INDEX knowledge_review_revision; DROP INDEX knowledge_review_decision_cause; DROP INDEX knowledge_record_live_statement; DROP INDEX input_command_pending; DROP TABLE memory_review_visit; DROP TABLE memory_review_policy;');
      older.pragma('user_version = 19'); older.prepare('DELETE FROM schema_version WHERE version>=20').run();
    } finally { older.close(); }
    await runner.evaluate(f.path, 'forward'); await runner.apply(f.path, 'forward', randomUUID());
    await runner.evaluate(f.path, 'reverse');
    const configured = new Database(f.path);
    configured.prepare("UPDATE memory_review_policy SET settings=json_set(settings,'$.maxModelCalls',12)").run();
    configured.close();
    await assert.rejects(runner.evaluate(f.path, 'reverse'), /roundtrip|retained|preserve/i);
    const check = new Database(f.path);
    try {
      assert.equal(check.pragma('user_version', { simple: true }), 20);
      assert.equal(JSON.parse((check.prepare('SELECT settings FROM memory_review_policy').get() as { settings: string }).settings).maxModelCalls, 12);
    } finally { check.close(); }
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
      assert.equal(live.pragma('user_version', { simple: true }), currentStorageSchema + 1);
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
    const plan = { version: 1, from: currentStorageSchema, to: currentStorageSchema + 1, forward: ['ALTER TABLE payload ADD COLUMN annotation TEXT'], reverse: ['ALTER TABLE payload DROP COLUMN annotation'] };
    const runner = migrations(plan); await runner.apply(f.path, 'forward', randomUUID());
    const live = new Database(f.path); live.prepare("UPDATE payload SET annotation='New meaning unavailable in the old schema'").run(); live.close();
    await assert.rejects(runner.apply(f.path, 'reverse', randomUUID()), /roundtrip/);
    const check = new Database(f.path);
    try { assert.equal(check.pragma('user_version', { simple: true }), currentStorageSchema + 1); assert.equal((check.prepare('SELECT annotation FROM payload LIMIT 1').get() as { annotation: string }).annotation, 'New meaning unavailable in the old schema'); }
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
    try { assert.equal(db.pragma('user_version', { simple: true }), currentStorageSchema); assert.equal(db.prepare("SELECT 1 FROM pragma_table_info('input_command') WHERE name='migration_note'").get(), undefined); }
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
    try { assert.equal(db.pragma('user_version', { simple: true }), currentStorageSchema); assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='corrupt_receipt'").get(), undefined); }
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
    try { assert.equal(db.pragma('user_version', { simple: true }), currentStorageSchema); db.exec('CREATE TABLE unreviewed(value TEXT)'); }
    finally { db.close(); }
    await assert.rejects(runner.ensure(f.path, 'reverse', randomUUID(), true), /recovery identity/);
    await assert.rejects(runner.apply(f.path, 'forward', randomUUID()), /source schema/);
  } finally { await f.close(); }
});
