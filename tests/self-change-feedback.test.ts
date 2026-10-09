import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { requireCurrentBase } from '../apps/server/src/self-change/base.ts';
import { ChangeBaseError } from '../apps/server/src/self-change/base-error.ts';
import { selfChangeRecovery } from '../apps/server/src/self-change/recovery-feedback.ts';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { RuntimeReleases } from '../apps/server/src/self-change/releases.ts';
import { EnginePackages } from '../apps/server/src/self-change/engine-packages.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import type { ChangeBase } from '../packages/protocol/src/self-change.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada base feedback ')), taskId = randomUUID(), proposalId = randomUUID(), tools = new LocalTools(directory);
  const seal = async (folder: string, proposalId: string, base?: ChangeBase) => {
    const id = randomUUID(), root = join(directory, folder, id); await mkdir(root, { recursive: true });
    const bytes = JSON.stringify({ id, proposalId, base, metadata: { build: { sourceHash: 'a'.repeat(64) } } });
    await writeFile(join(root, 'release.json'), bytes);
    return { id, hash: createHash('sha256').update(bytes).digest('hex') };
  };
  const runtime = await seal('runtime-releases', randomUUID());
  await writeFile(join(directory, 'runtime-releases', 'active.json'), JSON.stringify({ current: runtime, previous: null }));
  const current: ChangeBase = { runtime, engine: null, sourceHash: 'a'.repeat(64) }, previous: ChangeBase = { runtime: null, engine: null, sourceHash: 'b'.repeat(64) };
  const retained = join(directory, 'self-changes', proposalId); await mkdir(retained, { recursive: true });
  await writeFile(join(retained, 'evaluator.mjs'), '// Historical evaluator');
  await writeFile(join(retained, 'evaluation.json'), JSON.stringify({ outcome: 'passed' }));
  return { directory, taskId, proposalId, tools, current, previous, seal, retained,
    async close() { await tools.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada base feedback ')); await rm(directory, { recursive: true, force: true }); } };
}

test('base mismatch captures identity and unknown proposals never invent rebase arguments', async () => {
  const f = await fixture();
  try {
    await requireCurrentBase(f.directory, f.current, f.proposalId);
    await assert.rejects(requireCurrentBase(f.directory, f.previous, f.proposalId), error => {
      assert.ok(error instanceof ChangeBaseError);
      assert.equal(error.code, 'base_changed'); assert.equal(error.proposalId, f.proposalId);
      assert.deepEqual(error.currentBase, f.current); assert.deepEqual(error.candidateBase, f.previous);
      return true;
    });
    assert.equal(selfChangeRecovery(new ChangeBaseError(f.current), 'stage_self_change')?.recovery, null);
    assert.equal(selfChangeRecovery(new Error('Unrelated failure'), 'stage_self_change'), undefined);
  } finally { await f.close(); }
});

for (const tool of ['stage_self_change', 'stage_engine_change'] as const) test(`${tool} returns an actionable native failed receipt without altering retained work`, async context => {
  const f = await fixture();
  try {
    context.mock.method(ChangeCandidates.prototype, 'qualify', async () => ({ proposal: { id: f.proposalId, base: f.previous } }));
    const result = await f.tools.execute(f.taskId, randomUUID(), tool, { id: f.proposalId, packagePath: 'release' }, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'failed'); assert.equal(result.released, true);
    assert.deepEqual(result.value, selfChangeRecovery(new ChangeBaseError(f.current, f.previous, f.proposalId), tool));
    assert.deepEqual(selfChangeRecovery(new ChangeBaseError(f.current, f.previous, f.proposalId), tool)?.recovery?.arguments, { id: f.proposalId });
    assert.equal(await readFile(join(f.retained, 'evaluator.mjs'), 'utf8'), '// Historical evaluator');
    assert.deepEqual(await readdir(f.retained), ['evaluation.json', 'evaluator.mjs']);
  } finally { await f.close(); }
});

for (const tool of ['request_runtime_change', 'request_engine_change'] as const) test(`${tool} recovers the proposal from its verified target rather than the release ID`, async context => {
  const f = await fixture();
  try {
    const folder = tool === 'request_engine_change' ? 'engine-releases' : 'runtime-releases';
    const target = await f.seal(folder, f.proposalId, f.previous);
    if (tool === 'request_engine_change') context.mock.method(EnginePackages.prototype, 'verify', async () => ({}));
    else context.mock.method(RuntimeReleases.prototype, 'verify', async () => ({ release: { proposalId: f.proposalId, base: f.previous } }));
    const result = await f.tools.execute(f.taskId, randomUUID(), tool, { target, expected: tool === 'request_engine_change' ? null : f.current.runtime, mode: 'adopt', reason: 'Verify stale target feedback.' }, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'failed'); assert.equal(result.released, true);
    assert.deepEqual(result.value, selfChangeRecovery(new ChangeBaseError(f.current, f.previous, f.proposalId), tool));
    assert.notEqual(target.id, f.proposalId);
    assert.deepEqual(await readdir(f.retained), ['evaluation.json', 'evaluator.mjs']);
  } finally { await f.close(); }
});
