import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { WindowsProcess, type ProcessRequest } from '../apps/server/src/work/process.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

const signal = new AbortController().signal, authorize = async () => true;
class FixtureProcesses extends WindowsProcess {
  readonly requests: ProcessRequest[] = [];
  override async run(request: ProcessRequest) {
    this.requests.push(request);
    const stdout = execFileSync(request.executable, request.arguments, { cwd: request.cwd, input: request.input, encoding: 'utf8', windowsHide: true });
    return { outcome: 'exited' as const, started: true, released: true, exitCode: 0, stdout, stderr: '', outputBytes: Buffer.byteLength(stdout), truncated: false };
  }
}
async function fixture(behavior = 'Value calculation') {
  const directory = await mkdtemp(join(tmpdir(), 'Ada commit history ')), repository = join(directory, 'repository'), taskId = randomUUID(), id = randomUUID();
  await mkdir(repository);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trimEnd();
  git(repository, 'init'); await writeFile(join(repository, 'value.txt'), '1'); git(repository, 'add', '--all');
  git(repository, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Retain the original value');
  const processes = new FixtureProcesses(), candidates = new ChangeCandidates(directory, processes, git(repository, 'rev-parse', 'HEAD'));
  const files = new WorkspaceFiles(join(directory, 'workspaces', taskId)); await files.initialize();
  const evaluator = await files.write('evaluate.mjs', "import {readFile} from 'node:fs/promises'; const value=await readFile('value.txt','utf8'); console.log(JSON.stringify({checks:[{id:'value',passed:value==='2',detail:'Observed value '+value}],artifacts:[{name:'value',value}]}));", null, signal);
  const input = { repository, benefit: 'Return the requested value.', affectedBehavior: [behavior], uncertainty: 'The fixture covers this file only.', evaluator: { path: 'evaluate.mjs', hash: evaluator.hash }, criteria: [{ id: 'value', description: 'The observed value is two.', required: true }] };
  const prepared = await candidates.create(taskId, id, input, signal, authorize);
  await candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
  await writeFile(join(prepared.candidate, 'value.txt'), '2');
  const evaluation = await candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
  return { directory, id, taskId, candidates, processes, prepared, evaluation, git, async close() {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada commit history '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('qualified self-changes retain model-authored UTF-8 commit text literally with evaluated-file and source traceability', async () => {
  const f = await fixture();
  try {
    const subject = '  Correct\t the requested value 🙂 $(echo unsafe)  ', body = '  Return two for the evaluated input.\r\n\r\n# This explanation stays in history.\r\nLiteral `code`, α and 🙂 remain intact.  ';
    const qualified = await f.candidates.qualify(f.id, signal, authorize, { subject, body });
    assert.equal(f.git(f.prepared.candidate, 'log', '-1', '--format=%s'), 'Correct the requested value 🙂 $(echo unsafe)');
    const message = f.git(f.prepared.candidate, 'log', '-1', '--format=%B');
    assert.match(message, /Return two for the evaluated input\.\n\n# This explanation stays in history\./);
    assert.match(message, /Literal `code`, α and 🙂 remain intact\./);
    assert.match(message, /Changed files:\n- value\.txt/); assert.match(message, /Evaluation:\n- value: passed\. Observed value 2/);
    for (const [key, value] of [['Change', f.id], ['Task', f.taskId], ['Evaluation', f.evaluation.id], ['Evaluator', f.evaluation.evaluatorHash], ['Source', f.evaluation.sourceHash], ['Baseline', f.prepared.proposal.baselineCommit]]) assert.ok(message.includes(`Ada-${key}: ${value}`));
    assert.equal(f.git(f.prepared.candidate, 'show', 'HEAD:value.txt'), '2'); assert.equal(f.git(f.prepared.candidate, 'status', '--porcelain'), '');
    const request = f.processes.requests.find(request => request.arguments.includes('commit'))!;
    assert.ok(request.arguments.includes('--file=-')); assert.ok(request.arguments.includes('--cleanup=verbatim'));
    assert.equal(request.input!.toString('utf8'), message + '\n');
    assert.ok(!request.arguments.some(argument => argument.includes('$(echo unsafe)')));
    const repeated = await f.candidates.qualify(f.id, signal, authorize, { subject: 'Another summary', body: 'A retry must not rewrite history.' });
    assert.equal(repeated.sourceCommit, qualified.sourceCommit); assert.equal(f.git(f.prepared.candidate, 'log', '-1', '--format=%B'), message);
  } finally { await f.close(); }
});

test('old saved proposals and callers get a descriptive diff-based commit instead of an Ada UUID subject', async () => {
  const f = await fixture();
  try {
    const saved = JSON.parse(await readFile(join(f.directory, 'self-changes', f.id, 'proposal.json'), 'utf8'));
    assert.equal(saved.version, 1); assert.equal(saved.commitMessage, undefined);
    const reopened = new ChangeCandidates(f.directory, f.processes, f.prepared.proposal.baselineCommit);
    await reopened.qualify(f.id, signal, authorize);
    assert.equal(f.git(f.prepared.candidate, 'log', '-1', '--format=%s'), 'Update value calculation in value.txt');
    const message = f.git(f.prepared.candidate, 'log', '-1', '--format=%B');
    assert.ok(!message.split('\n')[0]!.includes(f.id)); assert.match(message, /Return the requested value\./);
    assert.ok(message.includes('Ada-Evaluation: ' + f.evaluation.id)); assert.ok(message.includes('Ada-Baseline: ' + f.prepared.proposal.baselineCommit));
  } finally { await f.close(); }
});

test('the qualification tool commits evaluated source before packaging and remains repeatable', async () => {
  const f = await fixture(), tools = new LocalTools(f.directory, f.processes);
  try {
    const args = { id: f.id, commitMessage: { subject: 'Correct the requested value', body: 'Return the evaluated value before building its package.' } };
    const result = await tools.execute(f.taskId, randomUUID(), 'qualify_self_change', args, signal, authorize);
    assert.equal(result.outcome, 'succeeded');
    const commit = f.git(f.prepared.candidate, 'rev-parse', 'HEAD');
    assert.notEqual(commit, f.prepared.proposal.baselineCommit);
    assert.equal(Reflect.get(result.value as object, 'sourceCommit'), commit);
    assert.equal(f.git(f.prepared.candidate, 'status', '--porcelain'), '');
    await tools.execute(f.taskId, randomUUID(), 'qualify_self_change', args, signal, authorize);
    assert.equal(f.git(f.prepared.candidate, 'rev-parse', 'HEAD'), commit);
    await writeFile(join(f.prepared.candidate, 'value.txt'), '3');
    const changed = await tools.execute(f.taskId, randomUUID(), 'qualify_self_change', args, signal, authorize);
    assert.equal(changed.outcome, 'failed');
    assert.match(String(Reflect.get(changed.value as object, 'error')), /changed after its evaluation/);
  } finally { await tools.close(); await f.close(); }
});

test('invalid commit subjects and binary controls fail before staging source, while shell syntax remains ordinary text', async () => {
  const f = await fixture();
  try {
    for (const commit of [{ subject: '', body: '' }, { subject: 'First line\nAnother line', body: '' }, { subject: 'x'.repeat(121), body: '' }, { subject: f.id, body: '' }, { subject: 'Ada change ' + f.id, body: '' }, { subject: 'Fix the value', body: 'contains\0binary' }]) {
      await assert.rejects(f.candidates.qualify(f.id, signal, authorize, commit), /commit subject|commit body/);
      assert.equal(f.git(f.prepared.candidate, 'rev-parse', 'HEAD'), f.prepared.proposal.baselineCommit);
      assert.equal(f.git(f.prepared.candidate, 'diff', '--cached', '--name-only'), '');
    }
    const marker = join(f.directory, 'injection-created.txt');
    await f.candidates.qualify(f.id, signal, authorize, { subject: 'Correct the value; echo injected > injection-created.txt', body: '$(Set-Content injection-created.txt injected)\n--amend\n"quoted text"' });
    assert.equal(await stat(marker).then(() => true, () => false), false);
    assert.equal(await stat(join(f.prepared.candidate, 'injection-created.txt')).then(() => true, () => false), false);
    assert.match(f.git(f.prepared.candidate, 'log', '-1', '--format=%B'), /\$\(Set-Content injection-created\.txt injected\)/);
  } finally { await f.close(); }
});

test('long fallback subjects preserve Unicode code points and the actual changed filename', async () => {
  const f = await fixture('日本語🙂'.repeat(45));
  try {
    await f.candidates.qualify(f.id, signal, authorize);
    const subject = f.git(f.prepared.candidate, 'log', '-1', '--format=%s');
    assert.ok(Array.from(subject).length <= 120); assert.ok(subject.endsWith(' in value.txt'));
    assert.ok(subject.includes('日本語🙂')); assert.ok(!subject.includes('\uFFFD'));
    const normalized = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(subject)); assert.equal(normalized, subject);
  } finally { await f.close(); }
});

test('lone high and low Unicode surrogates in either authored field are rejected before source staging', async () => {
  const f = await fixture();
  try {
    for (const surrogate of ['\uD800', '\uDC00']) for (const field of ['subject', 'body']) {
      const message = { subject: 'Correct the requested value', body: 'Keep the observed result in history.' };
      message[field as 'subject' | 'body'] += surrogate;
      await assert.rejects(f.candidates.qualify(f.id, signal, authorize, message), /well-formed Unicode text/);
      assert.equal(f.git(f.prepared.candidate, 'rev-parse', 'HEAD'), f.prepared.proposal.baselineCommit);
      assert.equal(f.git(f.prepared.candidate, 'diff', '--cached', '--name-only'), '');
    }
  } finally { await f.close(); }
});

test('both staging schemas accept authored messages and preserve old calls', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada commit schema ')), tools = new LocalTools(directory), taskId = randomUUID();
  try {
    for (const name of ['stage_self_change', 'stage_engine_change']) {
      const basic = { id: randomUUID(), packagePath: 'release/server' };
      await tools.prepare(taskId, name, basic);
      await tools.prepare(taskId, name, { ...basic, commitMessage: null });
      await tools.prepare(taskId, name, { ...basic, commitMessage: { subject: 'Freeze completed-task timers', body: 'Keep running timers live.' } });
      await assert.rejects(tools.prepare(taskId, name, { ...basic, commitMessage: { subject: 'Missing body' } }), /does not match/);
    }
  } finally {
    await tools.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada commit schema '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
