import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ensureDevelopment } from '../apps/server/src/self-change/development.ts';
import { sourceCheckout } from '../apps/server/src/self-change/source-checkout.ts';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';

async function main() {
const run = promisify(execFile), root = await mkdtemp(join(tmpdir(), 'Ada managed source ')), data = join(root, 'owner');
const previousPath = process.env.PATH;
const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
try {
  const repository = join(root, 'original'); await mkdir(repository);
  const git = async (...args: string[]) => (await run('git', args, { cwd: repository, windowsHide: true })).stdout.trim();
  await git('init'); await git('config', 'user.name', 'Ada fixture'); await git('config', 'user.email', 'ada@example.invalid');
  await git('config', 'core.autocrlf', 'true');
  await writeFile(join(repository, 'package.json'), JSON.stringify({ name: 'ada' }));
  await writeFile(join(repository, '.gitignore'), '/node_modules/'); await writeFile(join(repository, 'value.txt'), '1');
  await writeFile(join(repository, 'windows.txt'), 'A clean CRLF source file.\r\n');
  await git('add', '.'); await git('commit', '-m', 'Fixture baseline'); const commit = await git('rev-parse', 'HEAD');
  const development = join(data, 'app/resources/development'); await mkdir(development, { recursive: true });
  await run(process.execPath, [resolve('scripts/bundle-source.mjs'), repository, commit, join(development, 'source')], { windowsHide: true });
  const fixture = resolve('artifacts/development-fixture/resources/development');
  const toolManifest = JSON.parse(await readFile(join(fixture, 'toolchain.json'), 'utf8'));
  if (toolManifest.version === 2) for (const archive of toolManifest.archives) await cp(join(fixture, archive.path), join(development, archive.path));
  else await cp(join(fixture, 'toolchain'), join(development, 'toolchain'), { recursive: true });
  await cp(join(fixture, 'toolchain.json'), join(development, 'toolchain.json'));
  const empty = join(root, 'empty'); await mkdir(empty);
  process.env.PATH = join(process.env.SystemRoot ?? 'C:/Windows', 'System32');
  const checkout = await ensureDevelopment(data, runner);
  const npmVersion = await runner.run({ attempt: randomUUID(), executable: join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    arguments: ['-NoProfile', '-NonInteractive', '-Command', 'npm.cmd --version'], cwd: checkout, environment: processEnvironment(data) }, new AbortController().signal, async () => true);
  assert.equal(npmVersion.exitCode, 0); assert.equal(npmVersion.stdout.trim(), '11.19.0');
  assert.equal(await sourceCheckout(data, {}, empty), checkout);
  assert.equal(await readFile(join(checkout, 'value.txt'), 'utf8'), '1');
  const task = randomUUID(), workspace = new WorkspaceFiles(join(data, 'workspaces', task)); await workspace.initialize();
  const evaluator = "import {readFile} from 'node:fs/promises';const value=await readFile('value.txt','utf8');console.log(JSON.stringify({checks:[{id:'changed',passed:value==='2',detail:value}],artifacts:[{name:'value',value}]}));";
  const saved = await workspace.write('evaluate.mjs', evaluator, null, new AbortController().signal);
  const changes = new ChangeCandidates(data, runner, commit), id = randomUUID(), signal = new AbortController().signal, authorize = async () => true;
  const prepared = await changes.create(task, id, { repository: checkout, benefit: 'Test managed tools', affectedBehavior: ['fixture value'], uncertainty: 'Fixture only',
    evaluator: { path: 'evaluate.mjs', hash: saved.hash }, criteria: [{ id: 'changed', description: 'Value is 2', required: true }] }, signal, authorize);
  assert.equal((await changes.evaluate(id, randomUUID(), 'baseline', signal, authorize)).outcome, 'failed');
  await writeFile(join(prepared.candidate, 'value.txt'), '2');
  assert.equal((await changes.evaluate(id, randomUUID(), 'candidate', signal, authorize)).outcome, 'passed');
  const qualified = await changes.qualify(id, signal, authorize);
  const tools = processEnvironment(data);
  const portableGit = join(data, 'development/toolchain/git/cmd/git.exe');
  const history = await runner.run({ attempt: randomUUID(), executable: portableGit, arguments: ['show', `${qualified.sourceCommit}:value.txt`], cwd: checkout, environment: tools }, signal, authorize);
  assert.equal(history.stdout.trim(), '2'); assert.equal(history.released, true);
  const preparedTools = await stat(join(data, 'development/toolchain/node.exe'));
  assert.equal(await ensureDevelopment(data, runner), checkout);
  assert.equal((await stat(join(data, 'development/toolchain/node.exe'))).mtimeMs, preparedTools.mtimeMs, 'Repeat bootstrap must reuse verified tools.');
  assert.equal(await readFile(join(prepared.candidate, 'value.txt'), 'utf8'), '2');
  await assert.rejects(ensureDevelopment(data, runner, signal, async () => false), /Stopped before/);
  assert.equal(await ensureDevelopment(data, runner), checkout);
  await writeFile(join(development, 'source/checkout/value.txt'), 'tampered');
  await assert.rejects(ensureDevelopment(data, runner), /Development file changed/);
  assert.equal(await readFile(join(checkout, 'value.txt'), 'utf8'), '1');
  console.log(JSON.stringify({ passed: true, noSystemGitOrNpm: true, sourceCommit: commit, candidateCommit: qualified.sourceCommit,
    interruptedBootstrapRetried: true, tamperingRejected: true, candidatePreserved: true, evaluatorHash: createHash('sha256').update(evaluator).digest('hex') }));
} finally {
  if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
