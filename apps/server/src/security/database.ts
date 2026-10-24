import Database from 'better-sqlite3';
import { closeSync, openSync, readSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { dataKeyFor } from './data-key.ts';

const keys = new WeakMap<Database.Database, Buffer>();
interface CipherDatabase extends Database.Database { key(value: Buffer): number; rekey(value: Buffer): number }
function nativeDatabase(path: string, options: Database.Options) {
  if (!process.versions.electron) return new Database(path, options) as CipherDatabase;
  const server = join(process.resourcesPath, 'server', 'main.cjs');
  const client = [join(__dirname, '..', 'plugin-host', 'runtime.json'), join(process.resourcesPath, 'plugin-host', 'runtime.json')].find(path => existsSync(join(dirname(path), 'node_modules', 'better-sqlite3', 'package.json')));
  const require = createRequire(client ?? (existsSync(server) ? server : __filename));
  const nativeBinding = join(dirname(require.resolve('better-sqlite3/package.json')), 'prebuilds', `${process.platform}-${process.arch}.node`);
  return new Database(path, { ...options, nativeBinding }) as CipherDatabase;
}
export function openDatabase(path: string, options: Database.Options = {}, key: Buffer | null | undefined = undefined) {
  if (key === undefined) key = dataKeyFor(path);
  const db = nativeDatabase(path, options);
  try {
    if (key) {
      db.pragma("cipher='sqlcipher'"); db.key(key);
      db.pragma('temp_store=MEMORY');
      keys.set(db, key);
    }
    return db;
  } catch (error) { db.close(); throw error; }
}

/** VACUUM INTO keeps the source cipher, unlike the binding's unkeyed backup destination. */
export function copyDatabase(db: Database.Database, destination: string, destinationKey?: Buffer) {
  const key = keys.get(db);
  const expected = destinationKey ? Buffer.from(destinationKey) : dataKeyFor(destination);
  try { if (key && !expected?.equals(key)) throw new Error('Encrypted database copies require a protected destination with the same data key.'); }
  finally { expected?.fill(0); }
  db.prepare('VACUUM INTO ?').run(destination);
}

export function ordinaryDatabase(path: string) {
  let file: number;
  try { file = openSync(path, 'r'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  try { const header = Buffer.alloc(16); return readSync(file, header, 0, 16, 0) === 16 && header.equals(Buffer.from('SQLite format 3\0')); }
  finally { closeSync(file); }
}

/** Only call with exclusive ownership of the offline database. SQLite journals the rekey. */
export function encryptDatabase(path: string, key: Buffer) {
  if (!ordinaryDatabase(path)) {
    const db = openDatabase(path, { readonly: true, fileMustExist: true }, key);
    try { if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Encrypted storage failed verification.'); }
    finally { db.close(); }
    return;
  }
  const db = nativeDatabase(path, { fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('The existing database failed verification.');
    const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
    if (checkpoint[0]?.busy !== 0 || db.pragma('journal_mode=DELETE', { simple: true }) !== 'delete') throw new Error('Close all database users before encrypting Ada data.');
    db.pragma("cipher='sqlcipher'"); db.rekey(key);
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Encrypted storage failed verification.');
  } finally { db.close(); }
  const verified = openDatabase(path, { readonly: true, fileMustExist: true }, key);
  try { if (verified.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Encrypted storage failed verification after reopening.'); }
  finally { verified.close(); }
}
