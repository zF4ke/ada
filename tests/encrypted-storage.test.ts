import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import { mkdtemp, readFile, mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createDataKey } from '../apps/server/src/security/data-key.ts';
import { openDatabase, encryptDatabase, ordinaryDatabase } from '../apps/server/src/security/database.ts';
import { compactDatabaseCopy } from '../apps/server/src/work/journal-compaction.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { Checkpoints } from '../apps/server/src/checkpoints.ts';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('terminating offline rekey during its journal write preserves a database that can resume encryption', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada interrupted native rekey ')), path = join(directory, 'ada.sqlite');
  try {
    const legacy = new Database(path), payload = Buffer.alloc(512 * 1024, 'private-rekey-crash-sentinel');
    try { legacy.exec('CREATE TABLE original(id INTEGER PRIMARY KEY,payload BLOB)'); const insert = legacy.prepare('INSERT INTO original VALUES(?,?)'); legacy.transaction(() => { for (let id = 1; id <= 64; id++) insert.run(id, payload); })(); }
    finally { legacy.close(); }
    const key = await createDataKey(directory);
    const child = spawn(process.execPath, ['--input-type=module', '-e', "import {encryptDatabase} from './apps/server/src/security/database.ts'; import {dataKeyFor} from './packages/security/src/data-key.ts'; encryptDatabase(process.argv[1],dataKeyFor(process.argv[1]));", path], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const exited = once(child, 'exit'); let interrupted = false, errorText = '';
    child.stderr.on('data', bytes => { errorText += bytes.toString(); });
    const deadline = Date.now() + 15_000;
    while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
      if ((await stat(`${path}-journal`).catch(() => null))?.size! > 512) { interrupted = true; child.kill(); break; }
      await new Promise(done => setTimeout(done, 1));
    }
    if (child.exitCode === null && !interrupted) child.kill();
    await exited;
    assert.ok(interrupted, `The fixture did not reach an interrupted journal write. ${errorText}`);
    encryptDatabase(path, key); key.fill(0);
    const db = openDatabase(path, { readonly: true });
    try { assert.equal((db.prepare('SELECT count(*) n FROM original').get() as { n: number }).n, 64); for (const row of db.prepare('SELECT payload FROM original').iterate() as Iterable<{ payload: Buffer }>) assert.deepEqual(row.payload, payload); }
    finally { db.close(); }
    assert.equal(ordinaryDatabase(path), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('offline encryption preserves existing rows, FTS and vector search and rejects an unrelated key', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada encrypted storage ')), path = join(directory, 'ada.sqlite');
  let legacy: Database.Database | undefined, db: Database.Database | undefined;
  try {
    legacy = new Database(path); vector.load(legacy); legacy.pragma('journal_mode=WAL');
    legacy.exec('CREATE VIRTUAL TABLE notes USING fts5(text); CREATE VIRTUAL TABLE vectors USING vec0(embedding float[3]);');
    legacy.prepare('INSERT INTO notes(rowid,text) VALUES(?,?)').run(11, 'private-storage-sentinel');
    legacy.prepare('INSERT INTO vectors(rowid,embedding) VALUES(?,?)').run(1n, new Float32Array([1, 2, 3]));
    legacy.close(); legacy = undefined;
    const key = await createDataKey(directory);
    encryptDatabase(path, key);
    assert.equal(ordinaryDatabase(path), false);
    assert.equal((await readFile(path)).includes(Buffer.from('private-storage-sentinel')), false);
    db = openDatabase(path); vector.load(db); db.pragma('journal_mode=WAL');
    assert.deepEqual(db.prepare('SELECT rowid FROM notes WHERE notes MATCH ?').all('sentinel'), [{ rowid: 11 }]);
    assert.deepEqual(db.prepare('SELECT rowid FROM vectors WHERE embedding MATCH ? AND k=1').get(new Float32Array([1, 2, 3])), { rowid: 1 });
    db.prepare('INSERT INTO notes(text) VALUES(?)').run('private-new-wal-sentinel');
    assert.equal((await readFile(path + '-wal')).includes(Buffer.from('private-new-wal-sentinel')), false);
    const copy = join(directory, 'checkpoint.sqlite'); compactDatabaseCopy(db, copy);
    assert.equal(ordinaryDatabase(copy), false);
    const saved = openDatabase(copy, { readonly: true });
    try { assert.equal(saved.prepare('SELECT count(*) n FROM notes').get() && (saved.prepare('SELECT count(*) n FROM notes').get() as { n: number }).n, 2); }
    finally { saved.close(); }
    db.close(); db = undefined;
    encryptDatabase(path, key);
    const wrong = openDatabase(path, { readonly: true }, randomBytes(32));
    try { assert.throws(() => wrong.prepare('SELECT count(*) FROM sqlite_schema').get()); }
    finally { wrong.close(); }
  } finally { db?.close(); legacy?.close(); await rm(directory, { recursive: true, force: true }); }
});

test('encrypted persistence workers and checkpoints reopen without copying machine keys into the checkpoint', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada encrypted checkpoint '));
  let persistence: Persistence | undefined;
  try {
    await createDataKey(directory);
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    await persistence.knowledge('capture', { id: crypto.randomUUID(), causeId: crypto.randomUUID(), source: { kind: 'source', origin: 'owner', text: 'checkpoint-encryption-sentinel' } });
    const checkpoints = new Checkpoints(directory, persistence);
    const point = await checkpoints.create();
    const checkpointPath = join(directory, 'checkpoints', point.id, 'ada.sqlite');
    assert.equal(ordinaryDatabase(checkpointPath), false);
    assert.equal((await readFile(checkpointPath)).includes(Buffer.from('checkpoint-encryption-sentinel')), false);
    await checkpoints.verify(point.id);
    await persistence.close(); persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    assert.equal(ordinaryDatabase(join(directory, 'ada.sqlite')), false);
  } finally { await persistence?.close(); await rm(directory, { recursive: true, force: true }); }
});

test('peer-encrypted snapshots merge into an independently keyed PC and reject a different peer', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada encrypted peer ')), source = join(directory, 'source'), target = join(directory, 'target');
  let a: Persistence | undefined, b: Persistence | undefined;
  try {
    await mkdir(source); await mkdir(target); await createDataKey(source); await createDataKey(target);
    a = new Persistence(join(source, 'ada.sqlite')); b = new Persistence(join(target, 'ada.sqlite')); await Promise.all([a.ready, b.ready]);
    await a.knowledge('capture', { id: crypto.randomUUID(), causeId: crypto.randomUUID(), source: { kind: 'source', origin: 'owner', text: 'peer-encryption-sentinel' } });
    const snapshot = join(target, 'incoming.sqlite'), secret = randomBytes(32).toString('hex');
    await a.transfer('writeSnapshot', snapshot, secret);
    assert.equal(ordinaryDatabase(snapshot), false);
    assert.equal((await readFile(snapshot)).includes(Buffer.from('peer-encryption-sentinel')), false);
    await assert.rejects(b.transfer('inspectSnapshot', snapshot, randomBytes(32).toString('hex')));
    const result = await b.transfer('mergeSnapshot', snapshot, join(target, 'assets'), secret);
    assert.equal(result.added, 1);
  } finally { await Promise.all([a?.close(), b?.close()]); await rm(directory, { recursive: true, force: true }); }
});
