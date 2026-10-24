import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

test('build tools reuse a verified retained download across worktrees while offline', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada build download '));
  const { verifiedDownload } = await import(pathToFileURL(resolve('scripts/bundle-development.mjs')).href);
  const bytes = Buffer.from('retained official fixture bytes'), spec = { url: 'https://example.invalid/tool.zip', bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') };
  let downloads = 0;
  const offline = async () => { downloads++; throw new Error('HTTP 504 fixture'); };
  try {
    const bundled = join(directory, 'installed.zip'), shared = join(directory, 'shared', 'tool.zip'); await writeFile(bundled, bytes);
    const first = await verifiedDownload(spec, shared, [bundled], offline);
    assert.deepEqual(first, bytes); assert.equal(downloads, 0);
    await rm(bundled);
    assert.deepEqual(await verifiedDownload(spec, shared, [], offline), bytes);
    assert.equal(downloads, 0, 'A later worktree can reuse the validated shared archive without another network request.');
    await writeFile(shared, 'corrupt'); await writeFile(bundled, 'also corrupt');
    await assert.rejects(verifiedDownload(spec, shared, [bundled], offline), /504/);
    assert.equal(downloads, 1);
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada build download '));
    await rm(directory, { recursive: true, force: true });
  }
});

test('build tools reject an altered download before publishing it to the shared cache', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada build download '));
  const { verifiedDownload } = await import(pathToFileURL(resolve('scripts/bundle-development.mjs')).href);
  try {
    await mkdir(join(directory, 'cache'));
    const target = join(directory, 'cache', 'tool.zip'), bytes = Buffer.from('verified bytes');
    const spec = { url: 'https://example.invalid/tool.zip', bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') };
    await assert.rejects(verifiedDownload(spec, target, [], async () => new Response('altered bytes')), /digest/);
    await assert.rejects(readFile(target), { code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('offline search packaging carries the incoming verified archive into the next development kit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada search build download '));
  const { retainSearchArchive } = await import(pathToFileURL(resolve('scripts/bundle-search.mjs')).href);
  const bytes = Buffer.from('retained search archive fixture'), release = { url: 'https://example.invalid/search.zip', bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') };
  const name = `ripgrep-${release.hash}.zip`, incoming = join(directory, 'incoming'), server = join(directory, 'next/resources/server'), cache = join(directory, 'candidate/artifacts/development');
  const previousOffline = process.env.ADA_COMPOSITION_OFFLINE, previousFetch = globalThis.fetch;
  let downloads = 0;
  try {
    process.env.ADA_COMPOSITION_OFFLINE = '1';
    globalThis.fetch = async () => { downloads++; throw new Error('Unexpected download'); };
    await mkdir(incoming); await writeFile(join(incoming, name), bytes);
    const archive = await retainSearchArchive(server, { cache, release, environment: { ADA_COMPOSITION_DEVELOPMENT: incoming } });
    assert.deepEqual(await readFile(archive), bytes);
    assert.deepEqual(await readFile(join(server, '../development', name)), bytes, 'The next package must retain its own verified build input.');
    assert.equal(downloads, 0);
    await rm(cache, { recursive: true }); await writeFile(join(incoming, name), 'altered archive');
    await assert.rejects(retainSearchArchive(server, { cache, release, environment: { ADA_COMPOSITION_DEVELOPMENT: incoming } }), /offline cache/);
    assert.equal(downloads, 0, 'Offline mode must reject altered retained bytes without requesting a download.');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousOffline === undefined) delete process.env.ADA_COMPOSITION_OFFLINE; else process.env.ADA_COMPOSITION_OFFLINE = previousOffline;
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true });
  }
});
