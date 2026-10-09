import type Database from 'better-sqlite3';

const databaseStatements = new WeakMap<Database.Database, Map<string, Database.Statement>>();

/** Reuse fixed SQL templates on one connection. Changing values remain bound parameters. */
export class SqlStatements {
  private readonly statements: Map<string, Database.Statement>;
  constructor(private readonly db: Database.Database) {
    this.statements = databaseStatements.get(db) ?? new Map<string, Database.Statement>();
    databaseStatements.set(db, this.statements);
  }
  prepare(sql: string) {
    let statement = this.statements.get(sql);
    if (!statement) { statement = this.db.prepare(sql); this.statements.set(sql, statement); }
    return statement;
  }
}
