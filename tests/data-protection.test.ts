import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { Checkpoints } from '../apps/server/src/checkpoints.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { activateDataProtection, dataSecurityState, prepareDataProtection, recoverDataProtection, recoveryPath } from '../apps/server/src/security/data-protection.ts';
import { dataKeyFor, forgetDataKey, createDataKey } from '../packages/security/src/data-key.ts';
import { unwrapRecoveryKey } from '../packages/security/src/recovery.ts';
import { ordinaryDatabase } from '../apps/server/src/security/database.ts';
import { protectedStorageRequired, requireStorageProtection } from '../packages/security/src/capability.ts';
import { holdDraftWriter } from '../apps/server/src/security/configuration-lock.ts';
import { saveProtectedJson } from '../packages/security/src/protected-json.ts';
import { readStoredFile } from '../packages/security/src/files.ts';
import { protectDataDirectory } from '../apps/server/src/security/data-directory.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';

test('native data-directory permissions exclude inherited readers and protect existing children', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada permission café 日本語 😀 '));
  try {
    const child = join(directory, 'existing.txt'); await writeFile(child, 'disposable permission fixture');
    await protectDataDirectory(directory);
    const script = `$paths = @('${directory.replaceAll("'", "''")}', '${child.replaceAll("'", "''")}'); @($paths | ForEach-Object { $acl = if ([IO.Directory]::Exists($_)) { [IO.Directory]::GetAccessControl($_) } else { [IO.File]::GetAccessControl($_) }; @{ protected = $acl.AreAccessRulesProtected; sids = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }) } }) | ConvertTo-Json -Compress`;
    const result = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    const [root, file] = JSON.parse(result.stdout) as { protected: boolean; sids: string[] }[];
    assert.equal(root!.protected, true); assert.equal(root!.sids.length, 3);
    assert.deepEqual([...file!.sids].sort(), [...root!.sids].sort());
    assert.ok(root!.sids.includes('S-1-5-18')); assert.ok(root!.sids.includes('S-1-5-32-544'));
    await protectDataDirectory(directory);
    const repeated = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    assert.deepEqual(JSON.parse(repeated.stdout), [root, file]);
    await assert.rejects(protectDataDirectory(homedir()), /dedicated folder/);
    assert.equal(await readFile(child, 'utf8'), 'disposable permission fixture');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('master recovery resumes both activation crash windows before SQLite is encrypted', { skip: process.platform !== 'win32' }, async () => {
  for (const phase of ['pending', 'migrating'] as const) {
    const directory = await mkdtemp(join(tmpdir(), `Ada protection ${phase} recovery `));
    try {
      const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready; await persistence.close();
      const password = 'interrupted setup master password fixture';
      await prepareDataProtection(directory, password);
      const key = dataKeyFor(join(directory, 'security', 'pending.sqlite'))!;
      await saveProtectedJson(join(directory, 'data-key.json'), { version: 1, key: key.toString('hex') }); key.fill(0);
      await writeFile(join(directory, 'data-protection.json'), JSON.stringify({ version: 1, phase, updatedAt: new Date().toISOString() }));
      await writeFile(join(directory, 'data-key.json.dpapi'), 'unusable Windows key fixture'); forgetDataKey(directory);
      await writeFile(join(directory, 'security', 'data-key.json.dpapi'), 'unusable pending Windows key fixture'); forgetDataKey(join(directory, 'security'));
      assert.equal((await dataSecurityState(directory)).phase, 'needs-recovery');
      assert.equal(ordinaryDatabase(join(directory, 'ada.sqlite')), true);
      await recoverDataProtection(directory, password);
      assert.equal((await dataSecurityState(directory)).phase, phase);
      await activateDataProtection(directory);
      assert.equal((await dataSecurityState(directory)).phase, 'encrypted');
      const reopened = new Persistence(join(directory, 'ada.sqlite')); await reopened.ready; await reopened.close();
    } finally { forgetDataKey(directory); forgetDataKey(join(directory, 'security')); await rm(directory, { recursive: true, force: true }); }
  }
});

test('damaged historical checkpoint metadata remains invalid without blocking encryption', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada invalid protection checkpoints '));
  try {
    const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const points = new Checkpoints(directory, persistence, 'test', { maximumUnpinned: 4, maximumUnpinnedBytes: 1024 ** 3, minimumFreeBytes: 0 }), malformed = await points.create(), receipt = await points.create();
    await persistence.close();
    const bad = Buffer.from('{"damaged-private-checkpoint-sentinel":');
    await writeFile(join(directory, 'checkpoints', malformed.id, 'manifest.json'), bad);
    await writeFile(join(directory, 'checkpoints', receipt.id, 'protection-checkpoint.json'), bad);
    await prepareDataProtection(directory, 'checkpoint protection master fixture'); await activateDataProtection(directory);
    assert.equal((await dataSecurityState(directory)).phase, 'encrypted');
    assert.deepEqual(await readStoredFile(join(directory, 'checkpoints', malformed.id, 'manifest.json')), bad);
    assert.deepEqual(await readStoredFile(join(directory, 'checkpoints', receipt.id, 'protection-checkpoint.json')), bad);
    assert.equal((await readFile(join(directory, 'checkpoints', malformed.id, 'manifest.json'))).includes(bad), false);
    const reopened = new Persistence(join(directory, 'ada.sqlite')); await reopened.ready;
    try { const checks = new Checkpoints(directory, reopened); await assert.rejects(checks.verify(malformed.id)); await assert.rejects(checks.verify(receipt.id)); }
    finally { await reopened.close(); }
  } finally { forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});

test('master-password activation preserves existing memory, drafts, attachments and valid checkpoints through recovery', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protection activation ')); let persistence: Persistence | undefined;
  const password = 'original master password fixture', replacement = 'replacement master password fixture';
  try {
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const assets = new KnowledgeAssets(directory, persistence), bytes = Buffer.from('existing-private-attachment-sentinel'), asset = await assets.stage(bytes);
    const saved = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'existing-private-memory-sentinel', attachments: [{ id: randomUUID(), name: 'notes.txt', mediaType: 'text/plain', path: join(directory, 'assets', asset.hash.slice(0, 2), asset.hash), ...asset }] } });
    const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load(); await local.change(value => ({ ...value, draft: 'existing-private-draft-sentinel' }));
    const historicalDraft = join(directory, 'desktop', 'input.json.ada-backup-20260927-005604');
    await writeFile(historicalDraft, 'historical-private-draft-sentinel');
    const point = await new Checkpoints(directory, persistence).create();
    await persistence.close(); persistence = undefined;
    assert.equal(ordinaryDatabase(join(directory, 'ada.sqlite')), true);
    assert.equal((await prepareDataProtection(directory, password)).phase, 'pending');
    assert.equal(protectedStorageRequired(directory), false);
    await activateDataProtection(directory);
    assert.equal((await dataSecurityState(directory)).phase, 'encrypted');
    assert.equal((await readFile(historicalDraft)).includes(Buffer.from('historical-private-draft-sentinel')), false);
    assert.equal((await readStoredFile(historicalDraft)).toString(), 'historical-private-draft-sentinel');
    assert.equal(protectedStorageRequired(directory), true);
    assert.throws(() => requireStorageProtection(directory, {}), /cannot open encrypted/);
    requireStorageProtection(directory, { storageProtection: 1 });
    assert.equal(ordinaryDatabase(join(directory, 'ada.sqlite')), false);
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    assert.equal((await persistence.knowledge('inspect', saved.recordId))?.content.kind, 'source');
    assert.deepEqual(await new KnowledgeAssets(directory, persistence).read(asset.hash, asset.bytes), bytes);
    await new Checkpoints(directory, persistence).verify(point.id);
    const reopened = new LocalStateStore(join(directory, 'desktop', 'input.json')); await reopened.load(); assert.equal(reopened.read().draft, 'existing-private-draft-sentinel');
    await persistence.close(); persistence = undefined;
    await assert.rejects(prepareDataProtection(directory, replacement, 'wrong current password fixture'), /incorrect|damaged/);
    await prepareDataProtection(directory, replacement, password);
    await assert.rejects(unwrapRecoveryKey(await readFile(recoveryPath(directory)), password), /incorrect|damaged/);
    const recovered = await unwrapRecoveryKey(await readFile(recoveryPath(directory)), replacement);
    assert.ok(recovered.equals(dataKeyFor(join(directory, 'ada.sqlite'))!)); recovered.fill(0);
    await rm(join(directory, 'data-key.json.dpapi')); forgetDataKey(directory);
    assert.equal((await dataSecurityState(directory)).phase, 'needs-recovery');
    await assert.rejects(recoverDataProtection(directory, 'wrong recovery password fixture'), /incorrect|damaged/);
    await recoverDataProtection(directory, replacement);
    assert.equal((await dataSecurityState(directory)).phase, 'encrypted');
    // A retry after interruption must retain already-encrypted files and checkpoint validity.
    await writeFile(join(directory, 'data-protection.json'), JSON.stringify({ version: 1, phase: 'migrating', updatedAt: new Date().toISOString() }));
    await activateDataProtection(directory);
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    await new Checkpoints(directory, persistence).verify(point.id);
    const record = await persistence.knowledge('inspect', saved.recordId); assert.ok(record?.content.kind === 'source'); assert.equal(record.content.text, 'existing-private-memory-sentinel');
  } finally { await persistence?.close(); forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});

test('failed activation preserves the original corrupt database and never replaces it with an empty store', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protection failure ')), path = join(directory, 'ada.sqlite'), original = Buffer.from('damaged-database-original-sentinel');
  try {
    await writeFile(path, original); await prepareDataProtection(directory, 'long master password fixture');
    await assert.rejects(activateDataProtection(directory)); assert.deepEqual(await readFile(path), original);
    await assert.rejects(activateDataProtection(directory)); assert.deepEqual(await readFile(path), original);
    assert.notEqual((await dataSecurityState(directory)).phase, 'encrypted');
  } finally { forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});

test('racing initializers all load one committed data key', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada key creation race '));
  try {
    await mkdir(join(directory, 'keys'));
    const keys = await Promise.all(Array.from({ length: 4 }, () => createDataKey(join(directory, 'keys'))));
    for (const key of keys) { assert.ok(key.equals(keys[0]!)); }
    const original = Buffer.from(keys[0]!); keys[0]!.fill(0);
    assert.ok(dataKeyFor(join(directory, 'keys', 'ada.sqlite'))?.equals(original));
  } finally { forgetDataKey(join(directory, 'keys')); await rm(directory, { recursive: true, force: true }); }
});

test('activation refuses to change storage while the desktop can still save a draft', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protection draft lock '));
  const lock = await holdDraftWriter(directory);
  try {
    await prepareDataProtection(directory, 'draft-safe master password fixture');
    await assert.rejects(activateDataProtection(directory), /Close Ada|General settings/);
    assert.equal((await dataSecurityState(directory)).phase, 'pending');
    await assert.rejects(readFile(join(directory, 'data-key.json.dpapi')), { code: 'ENOENT' });
  } finally { await new Promise<void>(accept => lock.close(() => accept())); forgetDataKey(directory); await rm(directory, { recursive: true, force: true }); }
});
