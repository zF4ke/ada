import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { applyWorkspacePatch, PatchRecoveryError } from '../apps/server/src/work/file-patch.ts';
import { parseFilePatch, patchedText } from '../apps/server/src/work/file-patch-parser.ts';

const patch = (body: string) => `*** Begin Patch\n${body}\n*** End Patch`;
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada native patch ')), files = new WorkspaceFiles(root);
  return { root, files, signal: new AbortController().signal, close: () => rm(root, { recursive: true, force: true }) };
}

test('Codex grammar supports contexts, several hunks, EOF anchors and pure insertions', () => {
  const parsed = parseFilePatch(patch('*** Update File: code.ts\n@@ function sample() {\n-old\n+new\n@@\n tail\n-end\n+done\n*** End of File'));
  assert.equal(parsed[0]?.kind, 'update');
  assert.ok(parsed[0]?.kind === 'update');
  assert.equal(patchedText('function sample() {\r\nold\r\ntail\r\nend\r\n', parsed[0].chunks), 'function sample() {\r\nnew\r\ntail\r\ndone\r\n');
  assert.equal(patchedText('existing\n', [{ oldLines: [], newLines: ['added'], endOfFile: false }]), 'existing\nadded\n');
  assert.equal(patchedText('\uFEFFbefore\r\nkeep\n', [{ oldLines: ['before'], newLines: ['after'], endOfFile: false }]), '\uFEFFafter\r\nkeep\n');
  for (const text of ['*** Begin Patch\n*** End Patch', patch('*** Update File: x\n@@'), patch('*** Add File: x\nunprefixed')]) assert.throws(() => parseFilePatch(text));
});

test('one patch adds updates deletes and moves with verified receipts', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.root, 'old.txt'), 'before\r\nend\r\n');
    await writeFile(join(f.root, 'remove.txt'), 'remove'); await writeFile(join(f.root, 'move.txt'), 'move\n');
    const result = await applyWorkspacePatch(f.files, patch('*** Add File: nested/new.txt\n+added\n*** Update File: old.txt\n@@\n-before\n+after\n end\n*** Delete File: remove.txt\n*** Update File: move.txt\n*** Move to: moved.txt\n@@\n-move\n+moved'), f.signal);
    assert.equal(await readFile(join(f.root, 'old.txt'), 'utf8'), 'after\r\nend\r\n');
    assert.equal(await readFile(join(f.root, 'nested/new.txt'), 'utf8'), 'added\n');
    assert.equal(await readFile(join(f.root, 'moved.txt'), 'utf8'), 'moved\n');
    await assert.rejects(() => readFile(join(f.root, 'remove.txt'))); await assert.rejects(() => readFile(join(f.root, 'move.txt')));
    for (const file of result.files) assert.equal(await f.files.verify(file), true);
    assert.deepEqual(result.moved, [{ from: 'move.txt', to: 'moved.txt' }]);
    assert.deepEqual(result.deleted.map(item => item.path), ['remove.txt', 'move.txt']);
    assert.equal((await readdir(f.root)).some(name => name.startsWith('.ada-patch-')), false);
  } finally { await f.close(); }
});

test('all hunks validate before writing, stale observations and ambiguous anchors fail intact', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.root, 'file.txt'), 'repeat\nrepeat\n');
    const initial = await f.files.read('file.txt');
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Add File: new.txt\n+new\n*** Update File: file.txt\n@@\n-missing\n+changed'), f.signal), /not found/);
    await assert.rejects(() => readFile(join(f.root, 'new.txt')));
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Update File: file.txt\n@@\n-repeat\n+changed'), f.signal), /ambiguous/);
    await writeFile(join(f.root, 'file.txt'), 'outside\n');
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Delete File: file.txt'), f.signal, { 'file.txt': initial.hash }), /observed hash/);
    assert.equal(await readFile(join(f.root, 'file.txt'), 'utf8'), 'outside\n');
  } finally { await f.close(); }
});

test('cancellation and publication conflicts roll back earlier files without deleting outside edits', async () => {
  const f = await fixture();
  const body = patch('*** Update File: a.txt\n@@\n-original\n+changed\n*** Update File: b.txt\n@@\n-original\n+changed');
  try {
    for (const name of ['a.txt', 'b.txt']) await writeFile(join(f.root, name), 'original\n');
    let calls = 0;
    await assert.rejects(() => applyWorkspacePatch(f.files, body, f.signal, {}, async () => ++calls === 1), /Stopped/);
    for (const name of ['a.txt', 'b.txt']) assert.equal(await readFile(join(f.root, name), 'utf8'), 'original\n');
    const cancelled = new AbortController();
    await assert.rejects(() => applyWorkspacePatch(f.files, body, cancelled.signal, {}, async () => { cancelled.abort(); return true; }));
    assert.equal(await readFile(join(f.root, 'a.txt'), 'utf8'), 'original\n');
    calls = 0;
    await assert.rejects(() => applyWorkspacePatch(f.files, body, f.signal, {}, async () => {
      if (++calls === 2) { await writeFile(join(f.root, 'a.txt'), 'outside\n'); return false; } return true;
    }), PatchRecoveryError);
    assert.equal(await readFile(join(f.root, 'a.txt'), 'utf8'), 'outside\n');
    assert.equal(await readFile(join(f.root, 'b.txt'), 'utf8'), 'original\n');
    assert.ok((await readdir(f.root)).some(name => name.endsWith('.backup')));
  } finally { await f.close(); }
});

test('patch paths reject traversal links aliases and collisions before any edit', async () => {
  const f = await fixture();
  try {
    for (const name of ['../outside.txt', 'C:/outside.txt', 'NUL', 'file.txt:stream']) await assert.rejects(() => applyWorkspacePatch(f.files, patch(`*** Add File: ${name}\n+new`), f.signal));
    await symlink(f.root, join(f.root, 'linked'), 'junction');
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Add File: linked/other.txt\n+new'), f.signal), /links/);
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Add File: a.txt\n+first\n*** Add File: A.txt\n+second'), f.signal), /only once/);
    await assert.rejects(() => applyWorkspacePatch(f.files, patch('*** Add File: a.txt\n+first\n*** Add File: a.txt/child.txt\n+second'), f.signal), /overlap/);
    await assert.rejects(() => readFile(join(f.root, 'a.txt')));
  } finally { await f.close(); }
});
