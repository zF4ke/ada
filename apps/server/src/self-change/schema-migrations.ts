import type Database from 'better-sqlite3';
import { openDatabase, copyDatabase } from '../security/database.ts';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { parseSchemaMigration, schemaMigrationIdentity, type SchemaMigration, type MigrationDirection } from './schema-contract.ts';
export { parseSchemaMigration } from './schema-contract.ts';
type Table = { name: string; columns: string[]; digest: string };
type Protection = Pick<Table, 'name' | 'columns'>[];
type Inventory = { schema: string; tables: Table[] };
const bookkeeping = new Set(['schema_version', 'ada_schema_receipt']);
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const version = (db: Database.Database) => Number(db.pragma('user_version', { simple: true }));
const cell = (value: unknown) => typeof value === 'bigint' ? ['integer', value.toString()] : typeof value === 'number' ? ['real', Object.is(value, -0) ? '-0' : String(value)] : Buffer.isBuffer(value) ? ['blob', value.toString('base64')] : [typeof value, value];


function rowDigest(db: Database.Database, name: string, columns: string[]) {
  const statement = db.prepare(`SELECT ${columns.map(quote).join(',')} FROM ${quote(name)}`).raw().safeIntegers();
  const rows: string[] = [];
  for (const row of statement.iterate() as Iterable<unknown[]>) rows.push(hash(JSON.stringify(row.map(cell))));
  // Sorted hashes preserve duplicate rows without depending on a table's physical order or primary key.
  const digest = createHash('sha256'); for (const row of rows.sort()) digest.update(row);
  return `${rows.length}:${digest.digest('hex')}`;
}
function tableDefinitions(db: Database.Database): Protection {
  return (db.pragma('table_list') as { name: string; type: string; schema: string }[])
    .filter(table => table.schema === 'main' && table.type === 'table' && !bookkeeping.has(table.name) && (!table.name.startsWith('sqlite_') || table.name === 'sqlite_sequence'))
    .sort((a, b) => a.name.localeCompare(b.name)).map(table => {
      const columns = (db.prepare('SELECT name FROM pragma_table_xinfo(?) WHERE hidden=0 ORDER BY cid').all(table.name) as { name: string }[]).map(row => row.name);
      return { name: table.name, columns };
    });
}
function schemaIdentity(db: Database.Database) {
  const schema = db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name<>'ada_schema_receipt' AND tbl_name<>'ada_schema_receipt' ORDER BY type,name`).raw().all();
  return hash(JSON.stringify(schema));
}
function inventory(db: Database.Database): Inventory {
  return { schema: schemaIdentity(db), tables: tableDefinitions(db).map(table => ({ ...table, digest: rowDigest(db, table.name, table.columns) })) };
}
function preserve(db: Database.Database, before: Table[]) {
  for (const table of before) {
    if (rowDigest(db, table.name, table.columns) !== table.digest) throw new Error(`Migration changed retained values in ${table.name}.`);
  }
}
function healthy(db: Database.Database) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' || (db.pragma('foreign_key_check') as unknown[]).length) throw new Error('The migrated database failed integrity checks.');
}
function receiptTable(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS ada_schema_receipt (
    handoff TEXT NOT NULL, direction TEXT NOT NULL, migration_hash TEXT NOT NULL,
    source_version INTEGER NOT NULL, target_version INTEGER NOT NULL, committed_at TEXT NOT NULL, protection TEXT NOT NULL,
    source_schema TEXT NOT NULL, target_schema TEXT NOT NULL,
    PRIMARY KEY(handoff,direction)
  ) STRICT`);
}
const receiptSchema = (db: Database.Database) => JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE tbl_name='ada_schema_receipt' ORDER BY type,name").raw().all());

/** Runs under exclusive coordinator ownership, before opening any application stores. */
export class SchemaMigrations {
  readonly plan: SchemaMigration;
  readonly identity: string;
  constructor(plan: unknown, private readonly loadExtensions: (db: Database.Database) => void = () => {},
    private readonly expected?: { fromSchema: string; toSchema: string }, private readonly probe?: (path: string, schema: number) => Promise<void>) {
    this.plan = parseSchemaMigration(plan); this.identity = schemaMigrationIdentity(this.plan);
  }
  private open(path: string) {
    const db = openDatabase(path, { fileMustExist: true });
    try {
      this.loadExtensions(db); db.pragma('busy_timeout = 5000'); db.pragma('synchronous = FULL');
      // Table rebuilding may temporarily violate references. Check every reference before committing.
      db.pragma('foreign_keys = OFF'); return db;
    } catch (error) { db.close(); throw error; }
  }
  private versions(direction: MigrationDirection) {
    return direction === 'forward' ? { from: this.plan.from, to: this.plan.to } : { from: this.plan.to, to: this.plan.from };
  }
  private protection(db: Database.Database, direction: MigrationDirection): Protection {
    if (direction === 'forward') return tableDefinitions(db);
    const row = db.prepare("SELECT protection FROM ada_schema_receipt WHERE migration_hash=? AND direction='forward' ORDER BY rowid DESC LIMIT 1").get(this.identity) as { protection: string } | undefined;
    if (!row) throw new Error('The original schema preservation contract is missing.');
    return JSON.parse(row.protection) as Protection;
  }
  private mutate(db: Database.Database, direction: MigrationDirection, handoff: string, protection: Protection) {
    const expected = this.versions(direction);
    return db.transaction(() => {
      if (version(db) !== expected.from) throw new Error('The database schema changed before migration.');
      const sourceSchema = schemaIdentity(db), bookkeepingSchema = receiptSchema(db);
      const before = protection.map(table => ({ ...table, digest: rowDigest(db, table.name, table.columns) }));
      const receiptColumns = ['handoff', 'direction', 'migration_hash', 'source_version', 'target_version', 'committed_at', 'protection', 'source_schema', 'target_schema'];
      const receipts = rowDigest(db, 'ada_schema_receipt', receiptColumns);
      for (const sql of this.plan[direction]) db.prepare(sql).run();
      if (!db.inTransaction) throw new Error('Migration ended its transaction unexpectedly.');
      if (receiptSchema(db) !== bookkeepingSchema) throw new Error('Migration changed recovery bookkeeping schema.');
      if (rowDigest(db, 'ada_schema_receipt', receiptColumns) !== receipts) throw new Error('Migration changed retained recovery receipts.');
      preserve(db, before); healthy(db);
      db.pragma(`user_version = ${expected.to}`);
      const targetSchema = schemaIdentity(db);
      db.prepare('INSERT INTO ada_schema_receipt VALUES(?,?,?,?,?,?,?,?,?)').run(handoff, direction, this.identity, expected.from, expected.to, new Date().toISOString(), JSON.stringify(protection), sourceSchema, targetSchema);
      preserve(db, before); healthy(db);
      return inventory(db);
    }).immediate();
  }
  async evaluate(path: string, direction: MigrationDirection) {
    const directory = await mkdtemp(join(dirname(path), '.ada-schema-evaluation-'));
    const copy = join(directory, 'evaluation.sqlite'); let source: Database.Database | undefined, candidate: Database.Database | undefined;
    try {
      source = this.open(path);
      healthy(source);
      if (version(source) !== this.versions(direction).from) throw new Error('The migration does not match the current schema.');
      copyDatabase(source, copy);
      candidate = this.open(copy); receiptTable(candidate);
      const before = inventory(candidate);
      if (this.expected && before.schema !== (direction === 'forward' ? this.expected.fromSchema : this.expected.toSchema)) throw new Error('The source schema differs from its evaluated identity.');
      const protection = this.protection(candidate, direction);
      const after = this.mutate(candidate, direction, 'evaluation', protection);
      if (this.expected && after.schema !== (direction === 'forward' ? this.expected.toSchema : this.expected.fromSchema)) throw new Error('The target schema differs from its evaluated identity.');
      if (this.probe) { const probePath = join(directory, 'target.sqlite'); copyDatabase(candidate, probePath); await this.probe(probePath, this.versions(direction).to); }
      this.mutate(candidate, direction === 'forward' ? 'reverse' : 'forward', 'evaluation', protection);
      const restored = inventory(candidate);
      if (restored.schema !== before.schema || JSON.stringify(restored.tables) !== JSON.stringify(before.tables)) throw new Error('Migration roundtrip would lose or change current data.');
      if (this.probe) { const probePath = join(directory, 'source.sqlite'); copyDatabase(candidate, probePath); await this.probe(probePath, this.versions(direction).from); }
      return { migration: this.identity, direction, source: before, target: after, protection };
    } finally {
      candidate?.close(); source?.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
  async apply(path: string, direction: MigrationDirection, handoff: string) {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(handoff)) throw new Error('Invalid migration handoff identity.');
    // A transaction-local receipt resolves a crash after SQLite commit but before JSON publication.
    const existing = this.open(path);
    try {
      receiptTable(existing);
      const prior = existing.prepare('SELECT migration_hash AS hash,target_version AS target,target_schema AS schema FROM ada_schema_receipt WHERE handoff=? AND direction=?').get(handoff, direction) as { hash: string; target: number; schema: string } | undefined;
      if (prior) {
        if (prior.hash !== this.identity || prior.target !== this.versions(direction).to || version(existing) !== prior.target || schemaIdentity(existing) !== prior.schema) throw new Error('The migration receipt does not match the current schema.');
        healthy(existing); return { migration: this.identity, direction, repeated: true };
      }
    } finally { existing.close(); }
    const evidence = await this.evaluate(path, direction), db = this.open(path);
    try {
      db.transaction(() => {
        const actual = inventory(db);
        if (actual.schema !== evidence.source.schema || JSON.stringify(actual.tables) !== JSON.stringify(evidence.source.tables)) throw new Error('The database changed after migration evaluation.');
        this.mutate(db, direction, handoff, evidence.protection);
      }).immediate();
      return { migration: this.identity, direction, repeated: false };
    } finally { db.close(); }
  }
  async ensure(path: string, direction: MigrationDirection, handoff: string, allowUnchanged = false) {
    if (allowUnchanged) {
      const db = this.open(path);
      try { if (version(db) === this.versions(direction).to) {
        const expected = direction === 'forward' ? this.expected?.toSchema : this.expected?.fromSchema;
        if (!expected || schemaIdentity(db) !== expected) throw new Error('The current schema does not match the evaluated recovery identity.');
        healthy(db); return { migration: this.identity, direction, unchanged: true };
      } }
      finally { db.close(); }
    }
    return this.apply(path, direction, handoff);
  }
}
