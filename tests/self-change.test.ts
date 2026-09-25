import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { WindowsProcess, type ProcessRequest } from '../apps/server/src/work/process.ts';

const evaluator = `import {readFile} from 'node:fs/promises';
const observed=Number(await readFile('value.txt','utf8'));
console.log(JSON.stringify({checks:[{id:'correct-value',passed:observed===2,detail:'Observed value '+observed}],artifacts:[{name:'value',value:observed}]}));`;
const signal = new AbortController().signal, authorize = async () => true;
async function fixture(script = evaluator) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada self change ')), repository = join(directory, 'repository'), taskId = randomUUID();
  await mkdir(repository);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, windowsHide: true, stdio: 'pipe', encoding: 'utf8' });
  git('init'); await writeFile(join(repository, 'value.txt'), '1'); git('add', '.');
  git('-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Baseline');
  const files = new WorkspaceFiles(join(directory, 'workspaces', taskId)); await files.initialize();
  const retained = await files.write('evaluate.mjs', script, null, signal), candidates = new ChangeCandidates(directory);
  const input = { repository, benefit: 'Return the requested value.', affectedBehavior: ['Value calculation'], uncertainty: 'Only this synthetic example has been checked.',
    evaluator: { path: 'evaluate.mjs', hash: retained.hash }, criteria: [{ id: 'correct-value', description: 'The observed value equals two.', required: true }] };
  return { directory, repository, taskId, candidates, input, async close() {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada self change '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('self-change uses separate worktrees and retains baseline failures, candidate evidence, and later regressions', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const baseline = await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    assert.equal(baseline.outcome, 'failed'); assert.deepEqual(baseline.artifacts, [{ name: 'value', value: 1 }]);
    await writeFile(join(prepared.candidate, 'value.txt'), '2');
    const successId = randomUUID(), candidate = await f.candidates.evaluate(id, successId, 'candidate', signal, authorize);
    assert.equal(candidate.outcome, 'passed'); assert.notEqual(candidate.sourceHash, baseline.sourceHash);
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '1');
    assert.equal(await readFile(join(prepared.baseline, 'value.txt'), 'utf8'), '1');
    await assert.rejects(f.candidates.evaluate(id, successId, 'candidate', signal, authorize), /EEXIST/);
    await writeFile(join(prepared.candidate, 'value.txt'), '3');
    assert.equal((await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize)).outcome, 'failed');
    const reopened = await new ChangeCandidates(f.directory).inspect(id);
    assert.equal(reopened.evaluations.length, 3); assert.equal(reopened.evaluations[1]?.outcome, 'passed');
    assert.equal(reopened.comparison[0]?.candidate?.passed, false);
    assert.equal(reopened.proposal.criteria[0]?.description, f.input.criteria[0]?.description);
    const revisedEvaluator = `let text='';for await(const chunk of process.stdin)text+=chunk;
const {artifacts}=JSON.parse(text);console.log(JSON.stringify({checks:[{id:'positive-value',passed:artifacts[0].value>0,detail:'Observed '+artifacts[0].value}]}));`;
    const files = new WorkspaceFiles(join(f.directory, 'workspaces', f.taskId));
    const revised = await files.write('reassess.mjs', revisedEvaluator, null, signal);
    const reassessed = await f.candidates.reassess(f.taskId, id, randomUUID(), { reason: 'Compare a broader positivity criterion without discarding the exact-value requirement.',
      criteria: [{ id: 'positive-value', description: 'The observed value is positive.', required: true }], evaluator: { path: 'reassess.mjs', hash: revised.hash }, evaluations: [baseline.id, candidate.id] }, signal, authorize);
    assert.equal(reassessed.complete, true);
    assert.deepEqual(reassessed.reports.map(report => report.checks[0]?.detail), ['Observed 1', 'Observed 2']);
    assert.deepEqual(reassessed.reports[0]?.oldChecks, baseline.checks);
    const withReassessment = await f.candidates.inspect(id);
    assert.equal(withReassessment.evaluations[0]?.outcome, 'failed');
    assert.equal(withReassessment.reassessments.length, 1);
    assert.deepEqual(withReassessment.reassessments[0]?.revision.samples[1].artifacts, candidate.artifacts);
    await writeFile(join(prepared.baseline, 'value.txt'), '2');
    await assert.rejects(f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize), /baseline changed/);
  } finally { await f.close(); }
});

test('self-change rejects changed evaluators, dirty source checkouts and source mutation during evaluation', async () => {
  const f = await fixture(`import {writeFile} from 'node:fs/promises'; await writeFile('value.txt','2');\n${evaluator}`);
  try {
    await writeFile(join(f.repository, 'value.txt'), '9');
    await assert.rejects(f.candidates.create(f.taskId, randomUUID(), f.input, signal, authorize), /Commit or save/);
    await writeFile(join(f.repository, 'value.txt'), '1');
    const id = randomUUID(); await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const result = await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    assert.equal(result.outcome, 'failed'); assert.match(result.error!, /Source changed/);
    assert.match(result.stdout, /observed-output|Observed value/);
    await writeFile(join(f.directory, 'self-changes', id, 'evaluator.mjs'), evaluator);
    await assert.rejects(f.candidates.inspect(id), /evaluator changed/);
  } finally { await f.close(); }
});

test('stopping an evaluator cancels its owned process and retains an incomplete outcome without adoption', async () => {
  const f = await fixture("process.stderr.write('ready'); setInterval(()=>{},1000);");
  const abort = new AbortController();
  class ObservedProcess extends WindowsProcess {
    override run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>) {
      return super.run(request, signal, authorize, (channel, text) => { if (channel === 'stderr' && text.includes('ready')) abort.abort(); });
    }
  }
  try {
    const id = randomUUID(); await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const candidates = new ChangeCandidates(f.directory, new ObservedProcess());
    const result = await candidates.evaluate(id, randomUUID(), 'candidate', abort.signal, authorize);
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true);
    assert.equal(result.checks.length, 0);
    const retained = await f.candidates.inspect(id); assert.equal(retained.evaluations.length, 1); assert.deepEqual(retained.unresolved, []);
    const interrupted = randomUUID(); await writeFile(join(f.directory, 'self-changes', id, `evaluation-${interrupted}.started`), '');
    assert.deepEqual((await f.candidates.inspect(id)).unresolved, [interrupted]);
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '1');
  } finally { abort.abort(); await f.close(); }
});
