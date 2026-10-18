import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectSourceUpdate, requirePreservedSource } from '../apps/desktop/src/setup/source-preservation.ts';

const buildCommit = 'a'.repeat(40), ancestor = 'b'.repeat(40), newCommit = 'c'.repeat(40);
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada source preservation ')), source = join(root, 'package'), data = join(root, 'data');
  const server = join(source, 'resources/server'); await mkdir(server, { recursive: true });
  const integration = (value: unknown = { version: 1, buildCommit, supportedCommits: [buildCommit, ancestor] }) => writeFile(join(server, 'source-integration.json'), JSON.stringify(value));
  await writeFile(join(server, 'runtime.json'), JSON.stringify({ build: { commit: buildCommit } }));
  async function select(folder: 'runtime-releases' | 'engine-releases', sourceCommit: string) {
    const id = randomUUID(), path = join(data, folder, id); await mkdir(path, { recursive: true });
    const bytes = Buffer.from(JSON.stringify({ id, proposalId: randomUUID(), sourceCommit }));
    await writeFile(join(path, 'release.json'), bytes);
    const reference = { id, hash: createHash('sha256').update(bytes).digest('hex') };
    const selected = join(data, folder, 'active.json'); await writeFile(selected, JSON.stringify({ version: 1, current: reference,
      previous: null, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }));
    return { path, selected, bytes: await readFile(selected) };
  }
  return { root, source, data, server, integration, select, close: () => rm(root, { recursive: true, force: true }) };
}

test('integrated ancestors and proven equivalent commits are permitted for both selected release kinds', async () => {
  const f = await fixture();
  try {
    await f.integration({ version: 1, buildCommit, supportedCommits: [buildCommit, ancestor, newCommit] });
    await f.select('runtime-releases', ancestor); await f.select('engine-releases', newCommit);
    await requirePreservedSource(f.source, f.data);
  } finally { await f.close(); }
});

test('a new adopted source between checks is rejected without changing selections or retained files', async () => {
  const f = await fixture();
  try {
    await f.integration(); await f.select('runtime-releases', ancestor);
    await requirePreservedSource(f.source, f.data);
    const adopted = await f.select('runtime-releases', newCommit);
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /currently adopted runtime-releases source.*rebuild this installer/);
    assert.deepEqual(await readFile(adopted.selected), adopted.bytes);
    assert.ok(await readFile(join(adopted.path, 'release.json')));
    await f.select('runtime-releases', ancestor); await f.select('engine-releases', newCommit);
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /currently adopted engine-releases source/);
  } finally { await f.close(); }
});

test('malformed integration evidence and mismatched runtime build are rejected', async () => {
  const f = await fixture();
  try {
    for (const value of [null, {}, { version: 2, buildCommit, supportedCommits: [buildCommit] },
      { version: 1, buildCommit, supportedCommits: [ancestor] }, { version: 1, buildCommit, supportedCommits: [buildCommit, 'not-a-commit'] },
      { version: 1, buildCommit, supportedCommits: [buildCommit, buildCommit] }]) {
      await f.integration(value); await assert.rejects(() => requirePreservedSource(f.source, f.data), /Invalid source integration evidence/);
    }
    await f.integration(); await writeFile(join(f.server, 'runtime.json'), JSON.stringify({ build: { commit: newCommit } }));
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /does not match its packaged build/);
  } finally { await f.close(); }
});

test('source identity is sealed and missing legacy evidence is allowed only without selected releases', async () => {
  const f = await fixture();
  try {
    await requirePreservedSource(f.source, f.data);
    const selected = await f.select('runtime-releases', ancestor);
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /no source integration evidence/);
    await f.integration(); await writeFile(join(selected.path, 'release.json'), JSON.stringify({ sourceCommit: ancestor }));
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /identity could not be verified/);
    assert.deepEqual(await readFile(selected.selected), selected.bytes);
  } finally { await f.close(); }
});

test('an engine selected through sealed recovery metadata is still protected', async () => {
  const f = await fixture();
  try {
    await f.integration(); const selected = await f.select('engine-releases', newCommit);
    const value = JSON.parse(selected.bytes.toString('utf8'));
    await writeFile(selected.selected + '.recovery', JSON.stringify({ value, hash: createHash('sha256').update(JSON.stringify(value)).digest('hex') }));
    await rm(selected.selected);
    await assert.rejects(() => requirePreservedSource(f.source, f.data), /currently adopted engine-releases source/);
    await assert.rejects(() => readFile(selected.selected));
    assert.ok(await readFile(selected.selected + '.recovery'));
  } finally { await f.close(); }
});

test('an explicit replacement accepts only the exact inspected adopted source and retains its evidence', async () => {
  const f = await fixture();
  try {
    await f.integration(); const selected = await f.select('runtime-releases', newCommit);
    const review = await inspectSourceUpdate(f.source, f.data);
    assert.equal(review.integrated, false);
    assert.equal(review.releases[0]?.sourceCommit, newCommit);
    await requirePreservedSource(f.source, f.data, { mode: 'replace', reviewed: review });
    assert.deepEqual(await readFile(selected.selected), selected.bytes);
    await f.select('runtime-releases', ancestor);
    await assert.rejects(() => requirePreservedSource(f.source, f.data, { mode: 'replace', reviewed: review }), /changed.*review/i);
  } finally { await f.close(); }
});

test('replacement never bypasses tampered identities, malformed packages or a missing review', async () => {
  const f = await fixture();
  try {
    await f.integration(); const selected = await f.select('runtime-releases', newCommit);
    const review = await inspectSourceUpdate(f.source, f.data);
    await assert.rejects(() => requirePreservedSource(f.source, f.data, { mode: 'replace' } as never), /review/i);
    await writeFile(join(selected.path, 'release.json'), '{}');
    await assert.rejects(() => requirePreservedSource(f.source, f.data, { mode: 'replace', reviewed: review }), /identity could not be verified/);
    await f.integration({});
    await assert.rejects(() => inspectSourceUpdate(f.source, f.data));
  } finally { await f.close(); }
});
