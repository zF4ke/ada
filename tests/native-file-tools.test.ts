import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { validateCompletionEvidence } from '../apps/server/src/work/completion-evidence.ts';
import type { WorkAttempt } from '../packages/protocol/src/work.ts';

test('native edits require observed completion evidence', () => {
  const edit: WorkAttempt = { id: 'attempt', operationId: 'edit-operation', taskId: 'task', taskRevision: 1,
    generation: 'worker', number: 1, adapter: 'edit_file', request: {}, outcome: 'succeeded',
    admittedAt: '2026-10-09T00:00:00Z', sentAt: null, endedAt: null, retryAt: null, released: true, result: {} };
  assert.throws(() => validateCompletionEvidence([edit], []), /Verify the produced result/);
  assert.doesNotThrow(() => validateCompletionEvidence([edit], [edit.operationId]));
  assert.throws(() => validateCompletionEvidence([{ ...edit, adapter: 'apply_patch' }], []), /Verify the produced result/);
});

test('native apply_patch admits every source and destination and preserves uncertain recovery status', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada admitted patch ')), tools = new LocalTools(directory);
  const taskId = randomUUID(), files = tools.workspace(taskId), signal = new AbortController().signal;
  try {
    await files.initialize(); await writeFile(join(files.root, 'before.txt'), 'old\n');
    const args = { patchText: '*** Begin Patch\n*** Update File: before.txt\n*** Move to: after.txt\n@@\n-old\n+new\n*** Add File: added.txt\n+added\n*** End Patch' };
    const claims = await tools.prepare(taskId, 'apply_patch', args);
    assert.equal(claims.length, 3); assert.ok(claims.every(claim => claim.mode === 'write'));
    const result = await tools.execute(taskId, 'patch', 'apply_patch', args, signal, async () => true);
    assert.equal(result.outcome, 'succeeded');
    assert.equal(await readFile(join(files.root, 'after.txt'), 'utf8'), 'new\n');
    assert.equal(await readFile(join(files.root, 'added.txt'), 'utf8'), 'added\n');
    await assert.rejects(() => readFile(join(files.root, 'before.txt')));
    await writeFile(join(files.root, 'a.txt'), 'old\n'); await writeFile(join(files.root, 'b.txt'), 'old\n');
    const interrupted = { patchText: '*** Begin Patch\n*** Update File: a.txt\n@@\n-old\n+new\n*** Update File: b.txt\n@@\n-old\n+new\n*** End Patch' };
    let calls = 0;
    const uncertain = await tools.execute(taskId, 'patch-uncertain', 'apply_patch', interrupted, signal, async () => {
      if (++calls === 3) { await writeFile(join(files.root, 'a.txt'), 'outside\n'); return false; } return true;
    });
    assert.equal(uncertain.outcome, 'uncertain'); assert.equal(uncertain.released, true);
    assert.equal(await readFile(join(files.root, 'a.txt'), 'utf8'), 'outside\n');
  } finally { await tools.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('native edits reach prepared self-change candidate worktrees without changing the baseline', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada candidate native edit ')), tools = new LocalTools(directory);
  const taskId = randomUUID(), id = randomUUID(), repository = join(directory, 'repository'), signal = new AbortController().signal;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }).trim();
  try {
    await mkdir(repository); git('init'); git('config', 'core.autocrlf', 'false');
    await writeFile(join(repository, 'value.txt'), 'original\n'); git('add', '.');
    git('-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Baseline');
    const files = tools.workspace(taskId); await files.initialize();
    const evaluator = await files.write('evaluate.mjs', 'console.log("fixture");', null, signal);
    const prepared = await new ChangeCandidates(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')), git('rev-parse', 'HEAD')).create(taskId, id, {
      repository, benefit: 'Check native editing.', affectedBehavior: ['Fixture value'], uncertainty: 'Synthetic fixture only.',
      evaluator, criteria: [{ id: 'value', description: 'Check fixture value.', required: true }],
    }, signal, async () => true);
    const path = `changes/${id}/candidate/value.txt`, args = { path, oldString: 'original', newString: 'updated' };
    assert.equal((await tools.prepare(taskId, 'edit_file', args))[0]?.mode, 'write');
    await tools.execute(taskId, 'edit', 'edit_file', args, signal, async () => true);
    assert.equal(await readFile(join(prepared.candidate, 'value.txt'), 'utf8'), 'updated\n');
    assert.equal(await readFile(join(prepared.baseline, 'value.txt'), 'utf8'), 'original\n');
    assert.equal(await readFile(join(repository, 'value.txt'), 'utf8'), 'original\n');
  } finally { await tools.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('native file tools validate ranges, claim edits as writes and preserve literal replacement text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native file tools ')), tools = new LocalTools(directory);
  const taskId = 'fixture', files = tools.workspace(taskId), signal = new AbortController().signal;
  try {
    await files.initialize(); await writeFile(join(files.root, 'code.ts'), 'before\r\nold\r\nafter\r\n');
    const range = { path: 'code.ts', startLine: 2, lineCount: 1 };
    const readClaims = await tools.prepare(taskId, 'read_file', range);
    const readClaim = readClaims[0]; assert.ok(readClaim);
    assert.equal(readClaim.mode, 'read');
    const result = await tools.execute(taskId, 'read', 'read_file', range, signal, async () => true);
    assert.equal((result.value as { text: string }).text, 'old\r\n');
    const args = { path: 'code.ts', oldString: 'old', newString: '$HOME `literal` café\nnext', expectedHash: (result.value as { hash: string }).hash };
    const claims = await tools.prepare(taskId, 'edit_file', args);
    const editClaim = claims[0]; assert.ok(editClaim);
    assert.equal(editClaim.mode, 'write'); assert.equal(editClaim.key, readClaim.key);
    const edited = await tools.execute(taskId, 'edit', 'edit_file', args, signal, async () => true);
    assert.equal(edited.outcome, 'succeeded');
    assert.equal(await readFile(join(files.root, 'code.ts'), 'utf8'), 'before\r\n$HOME `literal` café\r\nnext\r\nafter\r\n');
    await assert.rejects(() => tools.prepare(taskId, 'read_file', { path: 'code.ts', startLine: 0 }));
    await assert.rejects(() => tools.prepare(taskId, 'edit_file', { ...args, oldString: '' }));
    await assert.rejects(() => tools.prepare(taskId, 'edit_file', { ...args, path: '../outside.ts' }));
  } finally { await tools.close(); await rm(directory, { recursive: true, force: true }); }
});
