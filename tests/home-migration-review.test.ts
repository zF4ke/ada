import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { exportHomeServer, importHomeServer } from '../apps/server/src/home-migration.ts';
import { defaultInstallation, writeInstallation } from '../apps/desktop/src/installation.ts';
import { createDataKey, dataKeyFor, forgetDataKey } from '../packages/security/src/data-key.ts';
import { wrapRecoveryKey } from '../packages/security/src/recovery.ts';
import { readStoredFile, writeStoredFile } from '../packages/security/src/files.ts';
import { sealHomeTransfer, withUnlockedHomeTransfer } from '../apps/server/src/security/home-transfer.ts';

const windows = { skip: process.platform !== 'win32' }, password = 'private review fixture password';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada home migration review '));
  const source = join(root, 'source'), target = join(root, 'target'), output = join(root, 'output');
  for (const path of [source, target, output]) await mkdir(path);
  for (const path of [source, target]) await writeInstallation(path, { ...defaultInstallation, serverPaused: true });
  const key = await createDataKey(source), recovery = await wrapRecoveryKey(key, password);
  await mkdir(join(source, 'security'));
  await writeFile(join(source, 'security/master-password.json'), recovery);
  await writeFile(join(source, 'data-protection.json'), JSON.stringify({ version: 1, phase: 'encrypted', updatedAt: new Date().toISOString(), recoveryHash: createHash('sha256').update(recovery).digest('hex') }));
  new ConversationStore(join(source, 'ada.sqlite')).close();
  await mkdir(join(source, 'desktop'));
  const draft = JSON.stringify({ draft: 'Preserve the encrypted source draft.', outbox: [] });
  await writeStoredFile(join(source, 'desktop/input.json'), Buffer.from(draft));
  return { root, source, target, output, key, draft,
    async close() { key.fill(0); for (const path of [source, target]) forgetDataKey(path); assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada home migration review ')); await rm(root, { recursive: true, force: true }); } };
}

for (const name of ['input.json', 'input.json.previous']) test(`encrypted home export rejects unauthenticated retained ${name} before publication`, windows, async () => {
  const f = await fixture();
  try {
    const path = join(f.source, 'desktop', name);
    if (name !== 'input.json') await writeStoredFile(path, Buffer.from('opaque historical draft copy'));
    const bytes = await readFile(path); bytes[64]! ^= 1; await writeFile(path, bytes);
    await assert.rejects(exportHomeServer(f.source, f.output, password));
    await assert.rejects(lstat(join(f.source, 'home-migration.json')), { code: 'ENOENT' });
    assert.deepEqual(await readdir(f.output), []);
    assert.deepEqual(await readFile(path), bytes);
  } finally { await f.close(); }
});

test('encrypted import reports the original transfer and replaces a stale process-local key cache', windows, async () => {
  const f = await fixture();
  try {
    const exported = await exportHomeServer(f.source, f.output, password);
    const oldKey = await createDataKey(f.target); oldKey.fill(0);
    // Simulate a fresh destination whose previous key was removed by setup while this process retained it.
    await rm(join(f.target, 'data-key.json.dpapi'));
    const result = await importHomeServer(f.target, exported.bundle, password);
    assert.equal(result.bundle, exported.bundle, 'A returned transfer path must survive private extraction cleanup.');
    const actual = dataKeyFor(join(f.target, 'ada.sqlite'));
    try { assert.deepEqual(actual, f.key); } finally { actual?.fill(0); }
    assert.equal((await readStoredFile(join(f.target, 'desktop/input.json'), 16 * 1024 * 1024, false)).toString(), f.draft);
    const repeated = await importHomeServer(f.target, exported.bundle, password);
    assert.equal(repeated.bundle, exported.bundle);
  } finally { await f.close(); }
});

test('encrypted import rejects an archive located inside the destination home', windows, async () => {
  const f = await fixture();
  try {
    const exported = await exportHomeServer(f.source, f.target, password);
    await assert.rejects(importHomeServer(f.target, exported.bundle, password), /outside Ada/);
    await assert.rejects(lstat(join(f.target, 'home-migration.json')), { code: 'ENOENT' });
    await assert.rejects(lstat(join(f.target, 'ada.sqlite')), { code: 'ENOENT' });
  } finally { await f.close(); }
});

test('removing the encrypted wrapper marker cannot downgrade a transfer or alter the destination', windows, async () => {
  const f = await fixture();
  try {
    const exported = await exportHomeServer(f.source, f.output, password);
    const installation = await readFile(join(f.target, 'installation.json'));
    await rm(join(exported.bundle, 'protection.json'));
    await assert.rejects(importHomeServer(f.target, exported.bundle, password));
    assert.deepEqual(await readdir(f.target), ['installation.json']);
    assert.deepEqual(await readFile(join(f.target, 'installation.json')), installation);
  } finally { await f.close(); }
});

test('encrypted import binds its inner recovery record to the password envelope which opened the transfer', windows, async () => {
  const f = await fixture();
  try {
    const exported = await exportHomeServer(f.source, f.output, password), inconsistent = join(f.output, 'inconsistent-transfer');
    const outer = JSON.parse(await readFile(join(exported.bundle, 'protection.json'), 'utf8')) as { recovery: string };
    await withUnlockedHomeTransfer(exported.bundle, password, async (payload, key) => {
      const recovery = await wrapRecoveryKey(key, 'a different private fixture password');
      const hash = createHash('sha256').update(recovery).digest('hex');
      await writeFile(join(payload, 'security/master-password.json'), recovery);
      const marker = JSON.parse(await readFile(join(payload, 'data-protection.json'), 'utf8'));
      marker.recoveryHash = hash; await writeFile(join(payload, 'data-protection.json'), JSON.stringify(marker));
      const manifest = JSON.parse(await readFile(join(payload, 'manifest.json'), 'utf8')) as { protection: { recoveryHash: string }; files: { path: string; hash: string; bytes: number }[] };
      manifest.protection.recoveryHash = hash;
      for (const entry of manifest.files.filter(entry => ['security/master-password.json', 'data-protection.json'].includes(entry.path))) {
        const bytes = await readFile(join(payload, entry.path)); entry.bytes = bytes.length; entry.hash = createHash('sha256').update(bytes).digest('hex');
      }
      await writeFile(join(payload, 'manifest.json'), JSON.stringify(manifest));
      await sealHomeTransfer(payload, inconsistent, key, Buffer.from(outer.recovery, 'base64'));
    });
    await assert.rejects(importHomeServer(f.target, inconsistent, password));
    assert.deepEqual(await readdir(f.target), ['installation.json']);
  } finally { await f.close(); }
});
