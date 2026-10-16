import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadProtectedJson, saveProtectedJson } from '../apps/server/src/security/protected-json.ts';

const validate = (input: unknown) => {
  if (!input || typeof input !== 'object' || !('token' in input) || typeof input.token !== 'string') throw new Error('Invalid fixture.');
  return input as { token: string };
};

test('DPAPI migration preserves device credentials and removes plaintext only after protection succeeds', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protected json ')), path = join(directory, 'device.json');
  const value = { token: 'device-credential-sentinel' };
  try {
    await writeFile(path, JSON.stringify(value));
    assert.deepEqual(await loadProtectedJson(path, validate), value);
    await assert.rejects(readFile(path), { code: 'ENOENT' });
    assert.equal((await readFile(`${path}.dpapi`)).includes(Buffer.from(value.token)), false);
    assert.deepEqual(await loadProtectedJson(path, validate), value);
    await saveProtectedJson(path, { token: 'replacement-sentinel' });
    assert.deepEqual(await loadProtectedJson(path, validate), { token: 'replacement-sentinel' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('protection failure preserves legacy credentials and corrupt ciphertext never falls back', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada protected json failure ')), path = join(directory, 'device.json');
  const text = JSON.stringify({ token: 'keep-until-protected' });
  const unavailable = async () => { throw new Error('Protection unavailable.'); };
  try {
    await writeFile(path, text);
    await assert.rejects(loadProtectedJson(path, validate, unavailable), /Protection unavailable/);
    assert.equal(await readFile(path, 'utf8'), text);
    await assert.rejects(readFile(`${path}.dpapi`), { code: 'ENOENT' });
    await writeFile(`${path}.dpapi`, 'corrupt');
    await assert.rejects(loadProtectedJson(path, validate, unavailable), /Protection unavailable/);
    assert.equal(await readFile(path, 'utf8'), text);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('invalid legacy data remains untouched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada invalid protected json ')), path = join(directory, 'device.json');
  try {
    await writeFile(path, '{"invalid":true}');
    await assert.rejects(loadProtectedJson(path, validate), /Invalid fixture/);
    assert.equal(await readFile(path, 'utf8'), '{"invalid":true}');
    await assert.rejects(readFile(`${path}.dpapi`), { code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
