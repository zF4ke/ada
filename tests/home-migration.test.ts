import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { exportHomeServer, importHomeServer, verifyHomeServer, cancelHomeTransfer } from '../apps/server/src/home-migration.ts';
import { assertHomeAvailable } from '../apps/server/src/home-availability.ts';
import { ownershipName } from '../apps/server/src/self-change/engine-handoff.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import { writeInstallation, defaultInstallation } from '../apps/desktop/src/installation.ts';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada home transfer '));
  const source = join(root, 'old-pc'), target = join(root, 'new-pc'), output = join(root, 'transfer');
  for (const path of [source, target, output]) { await mkdir(path); await writeInstallation(path, { ...defaultInstallation, serverPaused: true }); }
  return { root, source, target, output, async close() { assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}

test('home export preserves pending intake and rejects it until interpretation settles', async () => {
  const f = await fixture(), commandId = randomUUID(), content = 'A saved request must not run for the first time on the new host.';
  const p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready;
  try { await p.accept({ version: 1, conversationId: 'main', commandId, content }); }
  finally { await p.close(); }
  try {
    await assert.rejects(exportHomeServer(f.source, f.output), /Finish interpreting saved inputs/);
    await assertHomeAvailable(f.source);
    const db = new Database(join(f.source, 'ada.sqlite'), { readonly: true });
    try {
      assert.equal((db.prepare('SELECT status FROM input_handling WHERE command_id=?').get(commandId) as { status: string }).status, 'pending');
      const retained = db.prepare('SELECT p.inline_text FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id WHERE c.command_id=?').get(commandId) as { inline_text: string };
      assert.equal(retained.inline_text, content);
    } finally { db.close(); }
  } finally { await f.close(); }
});

test('home export leaves a queued engine switch untouched and refuses to move it', async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready; await p.close();
  const engine = new EngineState(f.source), id = randomUUID();
  const request = { id, taskId: null, mode: 'adopt' as const, target: { id: randomUUID(), hash: 'a'.repeat(64) }, expected: null, reason: 'Retained fixture switch.', createdAt: new Date().toISOString() };
  try {
    await engine.write(join(engine.root, 'requests', `${id}.json`), request, true);
    await assert.rejects(exportHomeServer(f.source, f.output), /queued engine switch/);
    assert.deepEqual(await engine.requests(), [request]);
    await assertHomeAvailable(f.source);
  } finally { await f.close(); }
});

test('home export refuses managed deletion copies until local cleanup completes', async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready;
  const deletion = randomUUID();
  try {
    const source = await p.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Private deletion fixture.' } });
    const plan = await p.deletionPlan([source.recordId]);
    await p.eraseKnowledge(deletion, plan.roots, plan.fingerprint);
  } finally { await p.close(); }
  try {
    await assert.rejects(exportHomeServer(f.source, f.output), /Finish local deletion cleanup/);
    await assertHomeAvailable(f.source);
    const after = new Persistence(join(f.source, 'ada.sqlite')); await after.ready;
    try { assert.equal((await after.deletionReceipt(deletion))?.state, 'files_pending'); }
    finally { await after.close(); }
  } finally { await f.close(); }
});

test('home move retains source, files, task history and Stop while pausing unfinished work on the new host', async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready;
  const id = randomUUID(), stoppedId = randomUUID();
  let assetHash = '', sourceId = '';
  try {
    const asset = await new KnowledgeAssets(f.source, p).stage(Buffer.from('retained portable attachment')); assetHash = asset.hash;
    const record = await p.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Keep the original evidence.', attachments: [{ id: randomUUID(), name: 'portable.txt', mediaType: 'text/plain', ...asset, path: join(f.source, 'assets', asset.hash.slice(0, 2), asset.hash) }] } }); sourceId = record.recordId;
    await p.work('apply', { commandId: randomUUID(), taskId: id, kind: 'start', goal: 'A fixture that must not run during migration.', model: 'fixture/model', dependencies: [] });
    const [stopped] = await p.work('apply', { commandId: randomUUID(), taskId: stoppedId, kind: 'start', goal: 'An explicitly stopped fixture.', model: 'fixture/model', dependencies: [] });
    await p.work('apply', { commandId: randomUUID(), taskId: stoppedId, kind: 'stop', revision: stopped!.revision });
    await mkdir(join(f.source, 'workspaces', id), { recursive: true }); await writeFile(join(f.source, 'workspaces', id, 'result.txt'), 'preserved artifact');
    const dependency = join(f.source, 'engine-releases', randomUUID(), 'package', 'resources', 'server', 'node_modules', 'retained-native');
    await mkdir(dependency, { recursive: true }); await writeFile(join(dependency, 'addon.node'), 'sealed dependency bytes');
    await writeFile(join(f.source, 'openrouter.key.dpapi'), 'machine-bound key must not transfer');
  } finally { await p.close(); }
  try {
    const exported = await exportHomeServer(f.source, f.output), manifest = await verifyHomeServer(exported.bundle);
    assert.equal(manifest.tasks, 2); assert.deepEqual(manifest.credentials, ['openrouter']);
    assert.ok(!manifest.files.some(file => file.path.includes('dpapi')));
    assert.ok(manifest.files.some(file => file.path.endsWith('node_modules/retained-native/addon.node')), 'Sealed engine dependencies must remain byte complete.');
    await assert.rejects(assertHomeAvailable(f.source), /exported/);
    const imported = await importHomeServer(f.target, exported.bundle); assert.equal(imported.tasks, 2);
    await assertHomeAvailable(f.target);
    const actual = new Persistence(join(f.target, 'ada.sqlite')); await actual.ready;
    try {
      const snapshot = await actual.snapshot(); assert.equal(snapshot.tasks?.find(task => task.id === id)?.intent, 'pause');
      assert.equal(snapshot.tasks?.find(task => task.id === stoppedId)?.intent, 'stop');
      const record = await actual.knowledge('inspect', sourceId); assert.equal(record?.content.kind, 'source');
      if (record?.content.kind === 'source') { assert.equal(record.content.text, 'Keep the original evidence.'); assert.ok(record.content.attachments?.[0]?.path.startsWith(f.target)); }
      assert.equal((await new KnowledgeAssets(f.target, actual).read(assetHash, Buffer.byteLength('retained portable attachment'))).toString(), 'retained portable attachment');
      await actual.work('apply', { commandId: randomUUID(), taskId: id, kind: 'stop', revision: snapshot.tasks!.find(task => task.id === id)!.revision });
    } finally { await actual.close(); }
    assert.equal(await readFile(join(f.target, 'workspaces', id, 'result.txt'), 'utf8'), 'preserved artifact');
    await importHomeServer(f.target, exported.bundle);
    const after = new Persistence(join(f.target, 'ada.sqlite')); await after.ready;
    try { assert.equal((await after.snapshot()).tasks!.find(task => task.id === id)!.intent, 'stop'); } finally { await after.close(); }
    const onward = await exportHomeServer(f.target, f.output);
    assert.notEqual(onward.bundle, exported.bundle, 'An imported home can later move to another PC.');
    assert.equal((await verifyHomeServer(onward.bundle)).tasks, 2);
    await assert.rejects(assertHomeAvailable(f.target), /exported/);
  } finally { await f.close(); }
});

test('home move refuses a live coordinator, changed bytes, extra files and replacement of newer owner knowledge', async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready; await p.close();
  const lock = createServer(socket => socket.destroy());
  const name = await ownershipName(f.source, 'coordinator');
  await new Promise<void>(accept => lock.listen(name, accept));
  try { await assert.rejects(exportHomeServer(f.source, f.output), /Stop Ada Server/); }
  finally { await new Promise<void>(accept => lock.close(() => accept())); }
  try {
    const exported = await exportHomeServer(f.source, f.output);
    await writeFile(join(exported.bundle, 'unexpected.txt'), 'unlisted');
    await assert.rejects(verifyHomeServer(exported.bundle), /inventory/); await rm(join(exported.bundle, 'unexpected.txt'));
    const bytes = await readFile(join(exported.bundle, 'ada.sqlite')); await writeFile(join(exported.bundle, 'ada.sqlite'), Buffer.concat([bytes, Buffer.from('changed')]));
    await assert.rejects(verifyHomeServer(exported.bundle), /verification/); await writeFile(join(exported.bundle, 'ada.sqlite'), bytes);
    const target = new Persistence(join(f.target, 'ada.sqlite')); await target.ready;
    const record = await target.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Do not replace newer knowledge.' } }); await target.close();
    await assert.rejects(importHomeServer(f.target, exported.bundle), /new server/);
    const check = new Persistence(join(f.target, 'ada.sqlite')); await check.ready;
    try { assert.equal((await check.knowledge('inspect', record.recordId))?.content.kind, 'source'); } finally { await check.close(); }
    await cancelHomeTransfer(f.source); await assertHomeAvailable(f.source);
  } finally { await f.close(); }
});

test('home import preserves destination model costs even when no notes or tasks exist', async () => {
  const f = await fixture();
  for (const path of [f.source, f.target]) { const persistence = new Persistence(join(path, 'ada.sqlite')); await persistence.ready; await persistence.close(); }
  const db = new Database(join(f.target, 'ada.sqlite'));
  const attempt = randomUUID();
  db.prepare('INSERT INTO model_attempt(attempt_id,fingerprint,value) VALUES(?,?,?)').run(attempt, 'retained-cost', JSON.stringify({ status: 'completed', cost: 0.01 }));
  db.close();
  try {
    const exported = await exportHomeServer(f.source, f.output);
    await assert.rejects(importHomeServer(f.target, exported.bundle), /model call history/);
    const check = new Database(join(f.target, 'ada.sqlite'), { readonly: true });
    try { assert.ok(check.prepare('SELECT 1 FROM model_attempt WHERE attempt_id=?').get(attempt)); } finally { check.close(); }
    await assertHomeAvailable(f.target);
  } finally { await f.close(); }
});

test('an interrupted publication keeps startup blocked and resumes the same verified transfer', { skip: process.platform !== 'win32' }, async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')), target = new Persistence(join(f.target, 'ada.sqlite'));
  await Promise.all([p.ready, target.ready]);
  const record = await p.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'A recoverable move.' } });
  await Promise.all([p.close(), target.close()]);
  let reader: Database.Database | undefined;
  try {
    const exported = await exportHomeServer(f.source, f.output);
    reader = new Database(join(f.target, 'ada.sqlite'), { readonly: true });
    await assert.rejects(importHomeServer(f.target, exported.bundle));
    await assert.rejects(assertHomeAvailable(f.target), /interrupted/);
    reader.close(); reader = undefined;
    await importHomeServer(f.target, exported.bundle); await assertHomeAvailable(f.target);
    const check = new Persistence(join(f.target, 'ada.sqlite')); await check.ready;
    try { assert.equal((await check.knowledge('inspect', record.recordId))?.content.kind, 'source'); } finally { await check.close(); }
  } finally { reader?.close(); await f.close(); }
});

test('moving an external source repository retains candidate branches and repairs their worktree references', async () => {
  const f = await fixture(), p = new Persistence(join(f.source, 'ada.sqlite')); await p.ready; await p.close();
  const run = promisify(execFile), repository = join(f.root, 'developer-source'), task = randomUUID(), proposal = randomUUID();
  const candidate = join(f.source, 'workspaces', task, 'changes', proposal, 'candidate');
  const git = (cwd: string, args: string[]) => run('git', ['-c', 'core.longpaths=true', '-C', cwd, ...args], { windowsHide: true });
  try {
    await mkdir(repository); await git(repository, ['init']);
    await writeFile(join(repository, 'package.json'), JSON.stringify({ name: 'ada' })); await writeFile(join(repository, 'example.txt'), 'original');
    await git(repository, ['add', '--all']); await git(repository, ['-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Original fixture']);
    await git(repository, ['worktree', 'add', '-b', `ada/change-${proposal}`, candidate]);
    await writeFile(join(candidate, 'example.txt'), 'candidate'); await git(candidate, ['add', '--all']);
    await git(candidate, ['-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Retained candidate']);
    const commit = (await git(candidate, ['rev-parse', 'HEAD'])).stdout.trim();
    await writeFile(join(f.source, 'source-checkout.json'), JSON.stringify({ path: repository }));
    const exported = await exportHomeServer(f.source, f.output); await importHomeServer(f.target, exported.bundle);
    const moved = join(f.target, 'workspaces', task, 'changes', proposal, 'candidate'), managed = join(f.target, 'development', 'checkout');
    assert.equal((await git(moved, ['rev-parse', 'HEAD'])).stdout.trim(), commit);
    assert.equal((await git(managed, ['rev-parse', `ada/change-${proposal}`])).stdout.trim(), commit);
    assert.ok((await git(managed, ['worktree', 'list', '--porcelain'])).stdout.replaceAll('\\', '/').includes(moved.replaceAll('\\', '/')));
    assert.equal(JSON.parse(await readFile(join(f.target, 'source-checkout.json'), 'utf8')).path, managed);
  } finally { await f.close(); }
});
