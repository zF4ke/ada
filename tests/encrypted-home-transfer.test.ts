import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sealHomeTransfer, withUnlockedHomeTransfer, isEncryptedHomeTransfer } from '../apps/server/src/security/home-transfer.ts';
import { dataKeyFor } from '../packages/security/src/data-key.ts';
import { openStoredFile, writeStoredChunks } from '../packages/security/src/files.ts';
import { wrapRecoveryKey } from '../packages/security/src/recovery.ts';

const password = 'a fixture master password';
const windows = { skip: process.platform !== 'win32' };
async function fixture(use: (source: string, bundle: string, key: Buffer) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'Ada encrypted home test ')), source = join(root, 'source'), bundle = join(root, 'bundle'), key = randomBytes(32);
  try { await mkdir(source); await writeFile(join(source, 'manifest.json'), 'private-home-transfer-sentinel'); await sealHomeTransfer(source, bundle, key, await wrapRecoveryKey(key, password)); await use(source, bundle, key); }
  finally { key.fill(0); await rm(root, { recursive: true, force: true }); }
}
async function plain(path: string, key: Buffer) {
  const file = await openStoredFile(path, false, key);
  try { const bytes = Buffer.alloc((await file.stat()).size); assert.equal((await file.read(bytes, 0, bytes.length, 0)).bytesRead, bytes.length); return bytes; }
  finally { await file.close(); }
}
async function replaceEncrypted(path: string, bytes: Buffer, key: Buffer) {
  await rm(path); await writeStoredChunks(path, bytes.length, (async function* () { yield bytes; })(), undefined, key);
}

test('encrypted home transfer preserves binary, empty, large and Unicode files without exposing names or content', windows, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada home round trip ')), source = join(root, 'source'), bundle = join(root, 'bundle'), key = randomBytes(32);
  let unlocked = '', callbackKey: Buffer | undefined;
  const files = new Map([['manifest.json', Buffer.from('private-home-transfer-sentinel')], ['empty', Buffer.alloc(0)], ['folder/café 日本語 😀.bin', randomBytes(193 * 1024)], ['raw.sqlite', Buffer.concat([Buffer.from('ADAFILE1'), randomBytes(2048)])]]);
  try {
    await mkdir(source);
    for (const [path, bytes] of files) { await mkdir(dirname(join(source, path)), { recursive: true }); await writeFile(join(source, path), bytes); }
    const recovery = await wrapRecoveryKey(key, password); await sealHomeTransfer(source, bundle, key, recovery);
    assert.equal(await isEncryptedHomeTransfer(source), false); assert.equal(await isEncryptedHomeTransfer(bundle), true);
    assert.deepEqual((await readdir(bundle)).sort(), ['files', 'manifest.enc', 'protection.json']);
    for (const path of ['manifest.enc', ...((await readdir(join(bundle, 'files'))).map(name => `files/${name}`))]) {
      const bytes = await readFile(join(bundle, path)); assert.equal(bytes.subarray(0, 8).toString(), 'ADAFILE1');
      assert.equal(bytes.includes(Buffer.from('private-home-transfer-sentinel')), false); assert.equal(bytes.includes(Buffer.from('café')), false);
      assert.equal(bytes.includes(key), false);
    }
    assert.equal((await readFile(join(bundle, 'protection.json'))).includes(key), false);
    const result = await withUnlockedHomeTransfer(bundle, password, async (directory, received, recoveryHash) => {
      unlocked = directory; callbackKey = received; assert.deepEqual(received, key);
      assert.equal(recoveryHash, createHash('sha256').update(recovery).digest('hex'));
      assert.deepEqual(dataKeyFor(join(directory, 'ada.sqlite')), key);
      assert.equal((await readdir(directory)).includes('data-key.json.dpapi'), false);
      for (const [path, bytes] of files) assert.deepEqual(await readFile(join(directory, path)), bytes);
      return 42;
    });
    assert.equal(result, 42); assert.equal(callbackKey?.every(byte => byte === 0), true);
    await assert.rejects(lstat(dirname(unlocked)), { code: 'ENOENT' });
  } finally { key.fill(0); await rm(root, { recursive: true, force: true }); }
});

test('wrong master password never calls the home transfer consumer', windows, async () => {
  await fixture(async (_source, bundle) => {
    let called = false;
    await assert.rejects(withUnlockedHomeTransfer(bundle, 'wrong fixture password', async () => { called = true; }), /master password is incorrect/);
    assert.equal(called, false);
  });
});

test('home transfer rejects header, chunk and manifest tampering before invoking the consumer', windows, async () => {
  await fixture(async (_source, bundle) => {
    for (const [path, offset] of [['files/00000000', 16], ['files/00000000', 64], ['manifest.enc', 64]] as const) {
      const target = join(bundle, path), saved = await readFile(target), changed = Buffer.from(saved); changed[offset]! ^= 1; await writeFile(target, changed);
      let called = false;
      try { await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => { called = true; })); assert.equal(called, false); }
      finally { await writeFile(target, saved); }
    }
  });
});

test('home transfer rejects extra files and missing inventory entries', windows, async () => {
  await fixture(async (_source, bundle) => {
    await writeFile(join(bundle, 'files', 'unexpected'), 'extra');
    await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => assert.fail('Unexpected callback')));
    await rm(join(bundle, 'files', 'unexpected')); await rm(join(bundle, 'files', '00000000'));
    await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => assert.fail('Unexpected callback')));
  });
});

test('authenticated manifest still rejects traversal, case duplicates, parent collisions and DPAPI paths', windows, async () => {
  await fixture(async (_source, bundle, key) => {
    const target = join(bundle, 'manifest.enc'), original = JSON.parse((await plain(target, key)).toString()) as { version: number; files: { path: string; file: string; bytes: number; hash: string }[] };
    for (const paths of [['../escape'], ['C:/escape'], ['x\\escape'], ['folder/key.dpapi'], ['data-key.json'], ['NUL.txt'], ['same', 'SAME'], ['parent', 'parent/child']]) {
      const files = paths.map((path, index) => ({ ...original.files[0]!, path, file: String(index).padStart(8, '0') }));
      await replaceEncrypted(target, Buffer.from(JSON.stringify({ version: 1, files })), key);
      await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => assert.fail('Unexpected callback')));
    }
  });
});

test('home transfer rejects an authenticated but incorrect content hash or size', windows, async () => {
  await fixture(async (_source, bundle, key) => {
    const target = join(bundle, 'manifest.enc'), original = JSON.parse((await plain(target, key)).toString()) as { version: number; files: { path: string; file: string; bytes: number; hash: string }[] };
    for (const change of [{ hash: '0'.repeat(64) }, { bytes: original.files[0]!.bytes + 1 }]) {
      await replaceEncrypted(target, Buffer.from(JSON.stringify({ ...original, files: [{ ...original.files[0], ...change }] })), key);
      await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => assert.fail('Unexpected callback')));
    }
  });
});

test('home transfer refuses linked source and archive directories', windows, async () => {
  await fixture(async (source, bundle, key) => {
    const linked = join(source, 'linked'); await symlink(bundle, linked, 'junction');
    const rejected = join(dirname(bundle), 'rejected');
    await assert.rejects(sealHomeTransfer(source, rejected, key, await wrapRecoveryKey(key, password)));
    await assert.rejects(lstat(rejected), { code: 'ENOENT' });
    await symlink(source, join(bundle, 'linked'), 'junction');
    await assert.rejects(withUnlockedHomeTransfer(bundle, password, async () => assert.fail('Unexpected callback')));
  });
});

test('consumer errors remove extracted files and wipe the supplied transfer key', windows, async () => {
  await fixture(async (_source, bundle) => {
    let unlocked = '', callbackKey: Buffer | undefined;
    await assert.rejects(withUnlockedHomeTransfer(bundle, password, async (directory, key) => { unlocked = directory; callbackKey = key; throw new Error('fixture consumer failed'); }), /fixture consumer failed/);
    assert.equal(callbackKey?.every(byte => byte === 0), true);
    await assert.rejects(lstat(dirname(unlocked)), { code: 'ENOENT' });
  });
});

test('sealing rejects key files and leaves an existing destination untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada home invalid source ')), source = join(root, 'source'), bundle = join(root, 'bundle'), key = randomBytes(32);
  try {
    await mkdir(source); await writeFile(join(source, 'secret.dpapi'), 'protected key');
    const recovery = await wrapRecoveryKey(key, password);
    await assert.rejects(sealHomeTransfer(source, bundle, key, recovery)); await assert.rejects(lstat(bundle), { code: 'ENOENT' });
    await rm(join(source, 'secret.dpapi')); await writeFile(join(source, 'file'), 'source');
    await mkdir(bundle); await writeFile(join(bundle, 'keep'), 'existing');
    await assert.rejects(sealHomeTransfer(source, bundle, key, recovery), { code: 'EEXIST' });
    assert.equal(await readFile(join(bundle, 'keep'), 'utf8'), 'existing');
  } finally { key.fill(0); await rm(root, { recursive: true, force: true }); }
});
