import { openDatabase, copyDatabase } from '../apps/server/src/security/database.ts';
import { readStoredFile } from '../packages/security/src/files.ts';
import * as vector from 'sqlite-vec';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, unlink, lstat, statfs, realpath } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { compactTaskTransition, compactTaskTransitionBatch, compactDatabaseCopy } from '../apps/server/src/work/journal-compaction.ts';

const at = process.argv.indexOf('--data-dir');
if (at < 0 || !process.argv[at + 1]) throw Error('Provide --data-dir with an offline Ada data directory.');
const directory = resolve(process.argv[at + 1]);
if (resolve(await realpath(directory)).toLowerCase() !== directory.toLowerCase()) throw Error('The data directory cannot be a link.');
const path = join(directory, 'ada.sqlite'), previous = join(directory, 'ada.sqlite.before-journal-compaction');
const reportPath = join(directory, 'journal-compaction.json');
const quote = name => `"${name.replaceAll('"', '""')}"`;
async function regular(path) {
  if (dirname(resolve(path)) !== directory) throw Error('Maintenance path escaped the data directory.');
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Maintenance requires regular files.');
  return stat;
}
function open(path, readonly = false) {
  const db = openDatabase(path, { readonly, fileMustExist: true });
  vector.load(db); db.pragma('foreign_keys=ON'); db.pragma('synchronous=FULL');
  return db;
}
function check(db) {
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(db.pragma('foreign_key_check'), []);
}
function signatures(db) {
  const tables = db.prepare("SELECT name,wr FROM pragma_table_list WHERE schema='main' AND type IN ('table','shadow') AND name NOT IN ('sqlite_schema','sqlite_stat1','sqlite_stat4') ORDER BY name").all();
  return tables.map(({ name, wr }) => {
    const hash = createHash('sha256'); let count = 0;
    const columns = db.prepare(`PRAGMA table_info(${quote(name)})`).all();
    const order = wr ? columns.filter(c => c.pk).sort((a,b) => a.pk-b.pk).map(c => quote(c.name)).join(',') : 'rowid';
    const select = wr ? '*' : 'rowid AS __maintenance_rowid__,*';
    for (const row of db.prepare(`SELECT ${select} FROM ${quote(name)} ORDER BY ${order}`).iterate()) {
      if (name === 'task_transition') row.value = JSON.stringify(compactTaskTransition(JSON.parse(row.value), row.kind));
      hash.update(JSON.stringify(row)); hash.update('\n'); count++;
    }
    return { table: name, count, hash: hash.digest('hex') };
  });
}
if (process.argv.includes('--finalize')) {
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  if (report.phase !== 'replaced' || report.previous !== previous || report.path !== path) throw Error('No verified replacement is awaiting finalization.');
  const db = open(path, true);
  try { check(db); } finally { db.close(); }
  await regular(previous); await unlink(previous);
  report.phase = 'complete'; await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ finalized: true, reclaimedBytes: report.beforeBytes - report.afterBytes }));
  process.exit(0);
}
if (!process.argv.includes('--apply')) throw Error('Stop Ada Server and desktop, then pass --apply. The original is retained until --finalize.');
try {
  const connection = JSON.parse((await readStoredFile(join(directory, 'connection.json'))).toString());
  if (Number.isSafeInteger(connection.pid)) {
    try { process.kill(connection.pid, 0); throw Error('Ada Server is still running.'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
try { await lstat(previous); throw Error('An earlier original database still needs recovery or finalization.'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const beforeBytes = (await regular(path)).size, space = await statfs(directory);
if (space.bavail * space.bsize < beforeBytes * 1.15 + 512 * 1024 ** 2) throw Error('Free disk space must fit a working copy and compact export before maintenance starts.');
const id = randomUUID(), working = join(directory, `journal-working-${id}.sqlite`), compact = join(directory, `journal-compact-${id}.sqlite`);
let source, stage, output, replaced = false;
try {
  source = open(path);
  const checkpoint = source.pragma('wal_checkpoint(TRUNCATE)');
  if (checkpoint.some(row => row.busy !== 0 || row.log > 0 || row.checkpointed > 0)) throw Error('The original WAL could not be fully truncated. Close every Ada database connection before maintenance.');
  console.error('Verifying the original database and canonical records.');
  check(source); const expected = signatures(source);
  console.error('Creating an isolated working copy. The original stays intact.');
  copyDatabase(source, working); source.close(); source = undefined;
  stage = open(working); stage.pragma('journal_mode=DELETE');
  let after = 0, changed = 0, bytesBefore = 0, bytesAfter = 0;
  console.error('Compacting duplicate event payloads.');
  while (true) {
    const batch = compactTaskTransitionBatch(stage, after, 32);
    after = batch.after; changed += batch.changed; bytesBefore += batch.bytesBefore; bytesAfter += batch.bytesAfter;
    if (batch.done) break;
  }
  console.error('Checking canonical records and exporting the compact database.');
  check(stage); assert.deepEqual(signatures(stage), expected);
  compactDatabaseCopy(stage, compact); stage.close(); stage = undefined;
  output = open(compact, true); check(output); assert.deepEqual(signatures(output), expected); output.close(); output = undefined;
  const afterBytes = (await regular(compact)).size;
  const report = { phase: 'verified', at: new Date().toISOString(), path, previous, beforeBytes, afterBytes, changed, bytesBefore, bytesAfter, tables: expected };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  // Keep the original until the replacement has started successfully.
  await rename(path, previous);
  try { await rename(compact, path); replaced = true; }
  catch (error) { await rename(previous, path); throw error; }
  report.phase = 'replaced'; await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ phase: report.phase, beforeBytes, afterBytes, changed, canonicalTablesPreserved: expected.length }));
} finally {
  source?.close(); stage?.close(); output?.close();
  for (const temporary of [working, ...(replaced ? [] : [compact])]) {
    try { await regular(temporary); await unlink(temporary); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
