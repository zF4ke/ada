import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDataKey } from '../packages/security/src/data-key.ts';
import { openStoredFile, readStoredFile, writeStoredFile, writeStoredChunks } from '../packages/security/src/files.ts';
import { wrapRecoveryKey, unwrapRecoveryKey } from '../packages/security/src/recovery.ts';
import { Attachments, readAttachment } from '../packages/protocol/src/attachment-files.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('encrypted files authenticate empty, boundary and resumed reads and reject tampering or another PC key', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protected file ')), other = join(directory, 'other');
  try {
    await createDataKey(directory); await mkdir(other); await createDataKey(other);
    for (const size of [0, 1, 65535, 65536, 65537, 131099]) {
      const bytes = randomBytes(size), path = join(directory, `${size}.bin`);
      await writeStoredFile(path, bytes);
      const raw = await readFile(path); assert.ok(raw.subarray(0, 8).equals(Buffer.from('ADAFILE1')));
      assert.deepEqual(await readStoredFile(path), bytes);
      const file = await openStoredFile(path);
      try {
        for (const start of [0, 10, 65530, size, size + 1]) {
          const buffer = Buffer.alloc(17); const result = await file.read(buffer, 0, buffer.length, start);
          assert.deepEqual(buffer.subarray(0, result.bytesRead), bytes.subarray(start, start + 17));
        }
      } finally { await file.close(); }
      const moved = join(other, `${size}.bin`); await copyFile(path, moved);
      await assert.rejects(readStoredFile(moved));
      const changed = Buffer.from(raw); changed[changed.length - 1]! ^= 1; await writeFile(path, changed);
      await assert.rejects(readStoredFile(path));
      await writeFile(path, raw.subarray(0, raw.length - 1)); await assert.rejects(readStoredFile(path));
    }
    const reused = Buffer.alloc(137), output = join(directory, 'reused.bin');
    await writeStoredChunks(output, 137 * 1000, (async function* () { for (let index = 0; index < 1000; index++) { reused.fill(index % 251); yield reused; } })());
    const saved = await readStoredFile(output);
    for (let index = 0; index < 1000; index++) assert.ok(saved.subarray(index * 137, (index + 1) * 137).equals(Buffer.alloc(137, index % 251)));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('attachments, import snapshots and desktop drafts retain their contents without plaintext disk copies', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada private content ')); let persistence: Persistence | undefined;
  try {
    await createDataKey(directory);
    const bytes = Buffer.from('private-attachment-sentinel'.repeat(4000));
    const attachment = await new Attachments(join(directory, 'assets')).stage({ name: 'notes.txt', data: bytes });
    assert.equal((await readFile(attachment.path)).includes(Buffer.from('private-attachment-sentinel')), false);
    assert.deepEqual(await readAttachment(attachment.path), bytes);
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const assets = new KnowledgeAssets(directory, persistence), staged = await assets.stageFile(attachment.path, new AbortController().signal);
    assert.deepEqual(await assets.read(staged.hash, staged.bytes), bytes);
    const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
    await local.change(value => ({ ...value, draft: 'private-draft-sentinel' }));
    assert.equal((await readFile(join(directory, 'desktop', 'input.json'))).includes(Buffer.from('private-draft-sentinel')), false);
    const reopened = new LocalStateStore(join(directory, 'desktop', 'input.json')); await reopened.load(); assert.equal(reopened.read().draft, 'private-draft-sentinel');
  } finally { await persistence?.close(); await rm(directory, { recursive: true, force: true }); }
});

test('master-password recovery authenticates its key and rejects wrong passwords and resource-parameter tampering', async () => {
  const key = randomBytes(32), password = 'correct horse battery staple';
  const wrapped = await wrapRecoveryKey(key, password);
  assert.equal(wrapped.includes(Buffer.from(password)), false); assert.equal(wrapped.includes(key), false);
  assert.deepEqual(await unwrapRecoveryKey(wrapped, password), key);
  await assert.rejects(unwrapRecoveryKey(wrapped, 'a different master password'), /incorrect|damaged/);
  const changed = JSON.parse(wrapped.toString()); changed.kdf = 'scrypt-999999999-8-1';
  await assert.rejects(unwrapRecoveryKey(Buffer.from(JSON.stringify(changed)), password), /invalid/);
  await assert.rejects(wrapRecoveryKey(key, 'too-short'), /12 characters/);
});
