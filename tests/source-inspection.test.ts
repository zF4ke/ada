import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { sourceInspection } from '../apps/server/src/self-change/source-inspection.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { buildIdentity } from '../apps/server/src/build-identity.ts';

const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const commit = 'a'.repeat(40), oldCommit = 'b'.repeat(40);
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada running source ')), repository = join(directory, 'developer-checkout');
  await mkdir(repository, { recursive: true });
  await writeFile(join(repository, 'package.json'), JSON.stringify({ name: 'ada', version: 'old' }));
  const bundle = async (root: string, revision = commit) => {
    const checkout = join(root, 'checkout'); await mkdir(checkout, { recursive: true });
    const bytes = JSON.stringify({ name: 'ada', version: 'current' }); await writeFile(join(checkout, 'package.json'), bytes);
    const text = JSON.stringify({ version: 1, commit: revision, dirty: false, bytes: Buffer.byteLength(bytes),
      files: [{ path: 'package.json', bytes: Buffer.byteLength(bytes), hash: digest(bytes) }] });
    await writeFile(join(root, 'source.json'), text);
    return { checkout, text };
  };
  const activate = async (folder: 'runtime-releases' | 'engine-releases', sourcePrefix: string, revision = commit) => {
    const id = randomUUID(), root = join(directory, folder, id), source = await bundle(join(root, sourcePrefix), revision);
    const text = JSON.stringify({ id, sourceCommit: commit, metadata: { build: { sourceHash: 'c'.repeat(64) } }, build: { sourceHash: 'c'.repeat(64) },
      files: [{ path: `${sourcePrefix}/source.json`, bytes: Buffer.byteLength(source.text), hash: digest(source.text) }] });
    await writeFile(join(root, 'release.json'), text);
    await writeFile(join(directory, folder, 'active.json'), JSON.stringify({ current: { id, hash: digest(text) } }));
    return { ...source, root };
  };
  return { directory, repository, bundle, activate, signal: new AbortController().signal,
    async close() { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada running source ')); await rm(directory, { recursive: true, force: true }); } };
}

test('installed source inspection exposes the current bundle while preserving an older development branch', async () => {
  const f = await fixture();
  try {
    const source = await f.bundle(join(f.directory, 'app/resources/development/source'));
    const result = await sourceInspection(f.directory, f.repository, f.signal, commit);
    assert.equal(result.path, source.checkout); assert.equal(result.commit, commit);
    assert.equal(JSON.parse(await readFile(join(result.path!, 'package.json'), 'utf8')).version, 'current');
    assert.equal(JSON.parse(await readFile(join(f.repository, 'package.json'), 'utf8')).version, 'old');
  } finally { await f.close(); }
});

for (const kind of ['runtime', 'engine'] as const) test(`${kind} source inspection follows the sealed selected revision`, async () => {
  const f = await fixture();
  try {
    await f.bundle(join(f.directory, 'app/resources/development/source'), oldCommit);
    const source = await f.activate(`${kind}-releases`, kind === 'runtime' ? 'development/source' : 'resources/development/source');
    const result = await sourceInspection(f.directory, f.repository, f.signal, oldCommit);
    assert.equal(result.path, source.checkout); assert.equal(result.commit, commit);
    assert.equal(result.sourceHash, 'c'.repeat(64));
    await writeFile(join(source.checkout, 'package.json'), '{"name":"ada","version":"tampered"}');
    await assert.rejects(sourceInspection(f.directory, f.repository, f.signal, oldCommit), /changed/);
  } finally { await f.close(); }
});

test('source inspection rejects an old bundle labelled as the current source and a changed source seal', async () => {
  const f = await fixture();
  try {
    const source = await f.activate('runtime-releases', 'development/source', oldCommit);
    await assert.rejects(sourceInspection(f.directory, f.repository, f.signal, oldCommit), /commit/);
    await writeFile(join(source.root, 'development/source/source.json'), source.text.replace(oldCommit, commit));
    await assert.rejects(sourceInspection(f.directory, f.repository, f.signal, oldCommit), /seal/);
  } finally { await f.close(); }
});

test('a development-only installation supplies exact revision inspection instead of claiming HEAD matches', async () => {
  const f = await fixture();
  try {
    const result = await sourceInspection(f.directory, f.repository, f.signal, commit);
    assert.equal(result.path, null); assert.equal(result.commit, commit); assert.equal(result.repository, f.repository);
    assert.match(result.usage, /git show/); assert.match(result.usage, /Do not read development HEAD/);
  } finally { await f.close(); }
});

test('the task contract separates current source inspection from its configured older development checkout', async () => {
  const f = await fixture(), tools = new LocalTools(f.directory);
  try {
    await mkdir(join(f.repository, '.git'));
    await writeFile(join(f.directory, 'source-checkout.json'), JSON.stringify({ path: f.repository }));
    const source = await f.bundle(join(f.directory, 'app/resources/development/source'), buildIdentity.commit!);
    const result = await tools.execute(randomUUID(), randomUUID(), 'self_change_contract', {}, f.signal, async () => true);
    assert.equal(result.outcome, 'succeeded', JSON.stringify(result.value));
    const value = result.value as { sourceCheckout: string; sourceInspection: { path: string; commit: string }; instructions: string };
    assert.equal(value.sourceCheckout, f.repository); assert.equal(value.sourceInspection.path, source.checkout);
    assert.equal(value.sourceInspection.commit, buildIdentity.commit); assert.match(value.instructions, /Inspect sourceInspection.path/);
    assert.equal(JSON.parse(await readFile(join(f.repository, 'package.json'), 'utf8')).version, 'old');
  } finally { await tools.close(); await f.close(); }
});

test('source inspection rejects files injected outside the declared inventory', async () => {
  const f = await fixture();
  try {
    const source = await f.bundle(join(f.directory, 'app/resources/development/source'));
    await writeFile(join(source.checkout, 'injected.ts'), 'unverified source');
    await assert.rejects(sourceInspection(f.directory, f.repository, f.signal, commit), /inventory changed/);
  } finally { await f.close(); }
});
