import { createHash, randomUUID } from 'node:crypto';
import { access, lstat, mkdir, open, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { basename, delimiter, join, resolve } from 'node:path';
import type { ChangeCommitMessage, ChangeCriteria, ChangeEvaluation, ChangeObservation, ChangeProposal } from '../../../../packages/protocol/src/self-change.ts';
import { WindowsProcess, processEnvironment, type ProcessOutcome } from '../work/process.ts';
import { WorkspaceFiles } from '../work/files.ts';
import { requireCurrentBase, runningSource } from './base.ts';
import { ChangeBaseError } from './base-error.ts';
import { buildIdentity } from '../build-identity.ts';
import { prepareLocalSourcePatches } from './local-source-patches.ts';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function authoredCommit(value?: ChangeCommitMessage | null): ChangeCommitMessage | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value.subject !== 'string' || typeof value.body !== 'string') throw new Error('Supply a commit subject and body describing the evaluated edits.');
  if (!value.subject.isWellFormed() || !value.body.isWellFormed()) throw new Error('The commit subject and body must contain well-formed Unicode text.');
  const subject = value.subject.trim().replace(/[ \t]+/g, ' '), body = value.body.replace(/\r\n?/g, '\n').split('\n').map(line => line.trimEnd()).join('\n').trim();
  if (!subject || /[\r\n\u2028\u2029\u0000-\u001f\u007f]/.test(subject) || Array.from(subject).length > 120 || uuid.test(subject) || /^Ada change\s+[a-f0-9-]{36}$/i.test(subject)) throw new Error('Write a concise, single-line commit subject describing the change, rather than a change UUID.');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body) || Array.from(body).length > 16000) throw new Error('The commit body must be ordinary text of at most 16000 characters.');
  return { subject, body };
}
function commitText(authored: ChangeCommitMessage | null, proposal: ChangeProposal, evaluation: ChangeEvaluation, paths: string[]) {
  const shorten = (value: string, length: number) => Array.from(value).length > length ? Array.from(value).slice(0, length - 3).join('') + '...' : value;
  const behavior = proposal.affectedBehavior[0]?.replace(/\s+/g, ' ').trim().toLowerCase();
  const file = shorten(basename(paths[0]!), 45), others = paths.length > 1 ? ` and ${paths.length - 1} other file${paths.length === 2 ? '' : 's'}` : '';
  const fallback = behavior ? `Update ${shorten(behavior, 120 - Array.from(file + others).length - 11)} in ${file}${others}` : `Update ${file}${others}`;
  const subject = authored?.subject ?? fallback;
  const body = authored?.body || proposal.benefit.trim();
  const checks = evaluation.checks.map(check => `- ${check.id}: ${check.passed ? 'passed' : 'failed'}. ${check.detail}`).join('\n');
  return `${subject}\n\n${body}\n\nChanged files:\n${paths.map(path => '- ' + path).join('\n')}\n\nEvaluation:\n${checks}\n\nAda-Change: ${proposal.id}\nAda-Task: ${proposal.taskId}\nAda-Evaluation: ${evaluation.id}\nAda-Evaluator: ${evaluation.evaluatorHash}\nAda-Source: ${evaluation.sourceHash}\nAda-Baseline: ${proposal.baselineCommit}\n`;
}
export class ChangeExecutionError extends Error {
  constructor(message: string, readonly released: boolean, readonly execution?: Pick<ProcessOutcome, 'outcome' | 'started' | 'exitCode' | 'outputBytes' | 'truncated'>) { super(message); }
}
async function immutable(path: string, bytes: string | Buffer) {
  const file = await open(path, 'wx');
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
}
async function gitExecutable(environment: Record<string, string>) {
  const pathValue = Object.entries(environment).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
  for (const directory of pathValue.split(delimiter)) {
    const path = join(directory.replace(/^"|"$/g, ''), 'git.exe');
    try { await access(path); return resolve(path); } catch { /* Check the next PATH entry. */ }
  }
  throw new Error('Git is required to prepare a separate change workspace.');
}
function observation(value: unknown, criteria: ChangeCriteria[]): ChangeObservation {
  const result = value as ChangeObservation | null;
  if (!result || !Array.isArray(result.checks) || !Array.isArray(result.artifacts) ||
      result.checks.length !== criteria.length || new Set(result.checks.map(check => check.id)).size !== criteria.length ||
      result.checks.some(check => !check || !criteria.some(item => item.id === check.id) || typeof check.passed !== 'boolean' || typeof check.detail !== 'string') ||
      result.artifacts.some(artifact => !artifact || typeof artifact.name !== 'string' || !('value' in artifact))) throw new Error('The evaluator must report every saved criterion exactly once and retain its observed artifacts.');
  return result;
}

/** Saved criteria and evaluations are append-only. Worktrees are disposable code, never owner data. */
export class ChangeCandidates {
  private readonly root: string;
  constructor(private readonly directory: string, private readonly processes = new WindowsProcess(), private readonly installedCommit = buildIdentity.commit, private readonly nodeExecutable=process.execPath) { this.root = resolve(directory, 'self-changes'); }
  private path(id: string) { if (!uuid.test(id)) throw new Error('Invalid change identity.'); return join(this.root, id); }
  private async git(cwd: string, args: string[], signal: AbortSignal, authorize: () => Promise<boolean>, input?: Buffer, raw = false, overrides: Record<string, string> = {}) {
    const environment = { ...processEnvironment(this.directory), ...overrides };
    const result = await this.processes.run({ attempt: randomUUID(), executable: await gitExecutable(environment), arguments: ['-c', 'core.longpaths=true', ...args], cwd, environment, ...(input ? { input } : {}) }, signal, authorize);
    if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) {
      const execution = { outcome: result.outcome, started: result.started, exitCode: result.exitCode, outputBytes: result.outputBytes, truncated: result.truncated };
      throw new ChangeExecutionError(result.error || result.stderr || `Git did not complete. Outcome ${result.outcome}, exit ${result.exitCode}, truncated ${result.truncated}.`, result.released, execution);
    }
    return raw ? result.stdout : result.stdout.trimEnd();
  }
  async create(taskId: string, id: string, input: { repository: string; benefit: string; affectedBehavior: string[]; uncertainty: string; evaluator: { path: string; hash: string }; criteria: ChangeCriteria[]; assemblyBaseCommit?: string; evaluationBaselineCommit?:string }, signal: AbortSignal, authorize: () => Promise<boolean>) {
    if (!uuid.test(taskId) || !input.benefit.trim() || !input.uncertainty.trim() || !input.affectedBehavior.length || !input.criteria.length ||
        new Set(input.criteria.map(item => item.id)).size !== input.criteria.length) throw new Error('Describe the benefit, affected behavior, uncertainty, and distinct evaluation criteria.');
    const destination = this.path(id), repository = await realpath(resolve(input.repository));
    const top = await this.git(repository, ['rev-parse', '--show-toplevel'], signal, authorize);
    if (resolve(top).toLowerCase() !== repository.toLowerCase()) throw new Error('Choose the repository root.');
    if (await this.git(repository, ['status', '--porcelain'], signal, authorize)) throw new Error('Commit or save the repository changes before preparing a baseline.');
    const { base, manifest } = await runningSource(this.directory);
    let baselineCommit = input.evaluationBaselineCommit??this.installedCommit;
    if (manifest&&!input.evaluationBaselineCommit) {
      if (manifest.sourceCommit) baselineCommit = manifest.sourceCommit;
      else {
        // Older releases retained the evaluated source snapshot but not its final commit.
        const prior = await this.inspect(manifest.proposalId), candidate = join(prior.proposal.workspace, 'candidate');
        const snapshot = await this.source(candidate, signal, authorize);
        const evaluation = prior.evaluations.filter(value => value.side === 'candidate' && value.outcome === 'passed').at(-1);
        if (!evaluation || snapshot.hash !== (manifest.sourceHash ?? evaluation.sourceHash) ||
            await this.git(candidate, ['status', '--porcelain'], signal, authorize)) throw new Error('The active release source cannot be recovered from its retained worktree. Restore its committed source before preparing another change.');
        baselineCommit = await this.git(candidate, ['rev-parse', 'HEAD'], signal, authorize);
      }
    }
    if (!baselineCommit || !/^[a-f0-9]{40,64}$/.test(baselineCommit)) throw new Error('The running release has no valid source commit.');
    try { await this.git(repository, ['cat-file', '-e', `${baselineCommit}^{commit}`], signal, authorize); }
    catch (error) {
      if (error instanceof ChangeExecutionError && !error.released || signal.aborted) throw error;
      const managed = await realpath(join(this.directory, 'development', 'checkout')).catch(() => null);
      if (!managed || managed.toLowerCase() !== repository.toLowerCase()) {
        throw new Error(`The running source commit ${baselineCommit} is missing from this checkout. Fetch that commit before preparing the change; do not substitute an older branch.`);
      }
      // An adopted release can change after the task read its self-change contract.
      // Import the verified bundled history without moving retained HEAD or branches.
      const { ensureDevelopment } = await import('./development.ts');
      await ensureDevelopment(this.directory, this.processes, signal, authorize);
      await this.git(repository, ['cat-file', '-e', `${baselineCommit}^{commit}`], signal, authorize);
    }
    const workspace = resolve(this.directory, 'workspaces', taskId, 'changes', id);
    const evaluator = await new WorkspaceFiles(join(this.directory, 'workspaces', taskId)).verifiedBytes(input.evaluator.path, input.evaluator.hash, signal);
    if (!await authorize()) throw new Error('Stopped before preparing the change.'); signal.throwIfAborted();
    await mkdir(this.root, { recursive: true }); await mkdir(destination);
    const proposal: ChangeProposal = { version: 1, id, taskId, createdAt: new Date().toISOString(), benefit: input.benefit, affectedBehavior: input.affectedBehavior,
      uncertainty: input.uncertainty, repository, baselineCommit, ...(input.assemblyBaseCommit?{assemblyBaseCommit:input.assemblyBaseCommit}:{}), base, workspace, evaluator: { hash: hash(evaluator), bytes: evaluator.length }, criteria: input.criteria };
    await immutable(join(destination, 'evaluator.mjs'), evaluator);
    await immutable(join(destination, 'proposal.json'), JSON.stringify(proposal));
    await mkdir(workspace, { recursive: true });
    await this.git(repository, ['worktree', 'add', '--detach', join(workspace, 'baseline'), baselineCommit], signal, authorize);
    if(input.assemblyBaseCommit&&!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(input.assemblyBaseCommit))throw new Error('An exact assembly-base commit is required.');
    const canonicalCandidate=input.assemblyBaseCommit||await lstat(join(this.directory,'plugins/selection.json')).catch(()=>null);
    await this.git(repository, [...(canonicalCandidate?['-c','core.autocrlf=false','-c','core.eol=lf']:[]),'worktree', 'add', '-b', `ada/change-${id}`, join(workspace, 'candidate'), input.assemblyBaseCommit??baselineCommit], signal, authorize);
    await requireCurrentBase(this.directory, base, proposal.id);
    return { proposal, baseline: join(workspace, 'baseline'), candidate: join(workspace, 'candidate') };
  }
  async inspect(id: string) {
    const directory = this.path(id), proposal = JSON.parse(await readFile(join(directory, 'proposal.json'), 'utf8')) as ChangeProposal;
    if (proposal.id !== id || proposal.version !== 1 || !uuid.test(proposal.taskId) || resolve(proposal.workspace) !== resolve(this.directory, 'workspaces', proposal.taskId, 'changes', id)) throw new Error('Invalid change proposal.');
    const evaluator = await readFile(join(directory, 'evaluator.mjs'));
    if (hash(evaluator) !== proposal.evaluator.hash || evaluator.length !== proposal.evaluator.bytes) throw new Error('The saved evaluator changed.');
    const evaluations = [] as ChangeEvaluation[];
    const names = await readdir(directory);
    for (const name of names.filter(name => /^evaluation-[a-f0-9-]+\.json$/.test(name)).sort()) {
      const evaluation = JSON.parse(await readFile(join(directory, name), 'utf8')) as ChangeEvaluation;
      if (evaluation.proposalId !== id || evaluation.evaluatorHash !== proposal.evaluator.hash) throw new Error('An evaluation does not match the saved criteria.');
      evaluations.push(evaluation);
    }
    evaluations.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const baseline = evaluations.filter(item => item.side === 'baseline').at(-1), candidate = evaluations.filter(item => item.side === 'candidate').at(-1);
    const comparison = proposal.criteria.map(criterion => ({ ...criterion, baseline: baseline?.checks.find(check => check.id === criterion.id) ?? null,
      candidate: candidate?.checks.find(check => check.id === criterion.id) ?? null }));
    const unresolved = names.filter(name => /^evaluation-[a-f0-9-]+\.started$/.test(name)).map(name => name.slice(11, -8)).filter(id => !evaluations.some(evaluation => evaluation.id === id));
    const reassessments = [];
    for (const name of names.filter(name => /^criteria-[a-f0-9-]+$/.test(name))) {
      const folder = join(directory, name), revision = JSON.parse(await readFile(join(folder, 'criteria.json'), 'utf8'));
      const reports = [];
      for (const file of (await readdir(folder)).filter(file => /^[a-f0-9-]+\.json$/.test(file))) reports.push(JSON.parse(await readFile(join(folder, file), 'utf8')));
      reassessments.push({ revision, reports });
    }
    return { proposal, evaluations, comparison, unresolved, reassessments };
  }
  private async source(workspace: string, signal: AbortSignal, authorize: () => Promise<boolean>) {
    const names = (await this.git(workspace, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], signal, authorize)).split('\0').filter(Boolean);
    const entries = [];
    for (const name of [...new Set(names)].sort()) {
      signal.throwIfAborted();
      const path = join(workspace, name);
      try {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Change workspaces must contain regular source files.');
        entries.push({ path: name, hash: hash(await readFile(path)) });
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; entries.push({ path: name, deleted: true }); }
    }
    return { entries, hash: hash(JSON.stringify(entries)) };
  }
  async qualify(id: string, signal: AbortSignal, authorize: () => Promise<boolean>, commitMessage?: ChangeCommitMessage | null) {
    const authored = authoredCommit(commitMessage);
    const retained = await this.inspect(id), candidate = retained.evaluations.filter(item => item.side === 'candidate').at(-1);
    if (!retained.evaluations.some(item => item.side === 'baseline' && item.checks.length === retained.proposal.criteria.length) ||
        !candidate || candidate.outcome !== 'passed' || !candidate.released) throw new Error('Compare the original baseline and a passing candidate before staging a release.');
    const source = await this.source(join(retained.proposal.workspace, 'candidate'), signal, authorize);
    if (source.hash !== candidate.sourceHash) throw new Error('The candidate changed after its evaluation. Evaluate it again before staging.');
    const workspace = join(retained.proposal.workspace, 'candidate');
    if (await this.git(workspace, ['status', '--porcelain'], signal, authorize)) {
      await this.git(workspace, ['add', '--all'], signal, authorize);
      const paths = (await this.git(workspace, ['diff', '--cached', '--name-only', '-z'], signal, authorize, undefined, true)).split('\0').filter(Boolean);
      if (!paths.length) throw new Error('The candidate changed while preparing its commit. Evaluate it again.');
      await this.git(workspace, ['-c', 'user.name=Ada', '-c', 'user.email=ada@localhost', 'commit', '--cleanup=verbatim', '--file=-'], signal, authorize,
        Buffer.from(commitText(authored, retained.proposal, candidate, paths), 'utf8'));
    }
    const build = createHash('sha256');
    for (const entry of source.entries.filter(entry => /^(apps\/|packages\/|resources\/|scripts\/|package(?:-lock)?\.json$|tsconfig\.json$)/.test(entry.path))) {
      build.update(entry.path).update('\0');
      if (entry.hash) build.update(Buffer.from(entry.hash, 'hex')); else build.update('deleted');
    }
    await this.git(workspace, ['merge-base', '--is-ancestor', retained.proposal.assemblyBaseCommit??retained.proposal.baselineCommit, 'HEAD'], signal, authorize);
    const sourceCommit = await this.git(workspace, ['rev-parse', 'HEAD'], signal, authorize);
    if ((await this.source(workspace, signal, authorize)).hash !== source.hash) throw new Error('The candidate changed while committing it. Evaluate it again.');
    return { proposal: retained.proposal, evaluation: candidate, sourceCommit, buildSourceHash: build.digest('hex') };
  }
  async rebase(taskId: string, id: string, previousId: string, signal: AbortSignal, authorize: () => Promise<boolean>) {
    signal.throwIfAborted();
    if (!await authorize()) throw new Error('Stopped before rebasing the candidate.');
    const previous = await this.inspect(previousId);
    if (previous.proposal.taskId !== taskId) throw new Error('Rebase only a candidate belonging to this task.');
    const candidate = join(previous.proposal.workspace, 'candidate'), original = await this.source(candidate, signal, authorize);
    let current = false;
    try { await requireCurrentBase(this.directory, previous.proposal.base, previousId); current = true; }
    catch (error) { if (!(error instanceof ChangeBaseError)) throw error; }
    if (current) {
      const baseline = join(previous.proposal.workspace, 'baseline'), baselineSource = await this.source(baseline, signal, authorize);
      const evaluated = previous.evaluations.filter(value => value.side === 'candidate').at(-1);
      const requiresEvaluation = Boolean(previous.unresolved.length) || !evaluated || evaluated.outcome !== 'passed' || !evaluated.released || evaluated.sourceHash !== original.hash ||
        !previous.evaluations.some(value => value.side === 'baseline' && value.released && value.sourceHash === baselineSource.hash && value.checks.length === previous.proposal.criteria.length);
      if ((await this.source(candidate, signal, authorize)).hash !== original.hash) throw new Error('The draft changed while checking its retained evaluation. Retry from the retained work.');
      await requireCurrentBase(this.directory, previous.proposal.base, previousId);
      signal.throwIfAborted();
      if (!await authorize()) throw new Error('Stopped before reusing the candidate.');
      return { proposal: previous.proposal, baseline, candidate, previousId, previousSourceHash: original.hash, conflicts: [], reused: true, requiresEvaluation };
    }
    const index = join(this.path(previousId), `rebase-index-${randomUUID()}`), environment = { GIT_INDEX_FILE: index };
    let patch = '', released = true;
    try {
      await this.git(candidate, ['read-tree', previous.proposal.baselineCommit], signal, authorize, undefined, false, environment);
      await this.git(candidate, ['add', '--all'], signal, authorize, undefined, false, environment);
      patch = await this.git(candidate, ['diff', '--cached', '--binary', previous.proposal.baselineCommit], signal, authorize, undefined, true, environment);
      if ((await this.source(candidate, signal, authorize)).hash !== original.hash) throw new Error('The draft changed while preparing its rebase. Retry from the retained work.');
    } catch (error) {
      released = !(error instanceof ChangeExecutionError) || error.released;
      throw error;
    } finally { if (released) await rm(index, { force: true }); }
    const bytes = await readFile(join(this.path(previousId), 'evaluator.mjs'));
    const files = new WorkspaceFiles(join(this.directory, 'workspaces', taskId));
    const saved = await files.write(`rebase-${id}.mjs`, bytes.toString('utf8'), null, signal);
    const next = await this.create(taskId, id, { ...previous.proposal, evaluator: { path: `rebase-${id}.mjs`, hash: saved.hash } }, signal, authorize);
    let conflicts: string[] = [];
    if (patch) {
      try { await this.git(next.candidate, ['apply', '--3way', '--index'], signal, authorize, Buffer.from(patch)); }
      catch (error) {
        if (error instanceof ChangeExecutionError && !error.released) throw error;
        conflicts = (await this.git(next.candidate, ['diff', '--name-only', '--diff-filter=U'], signal, authorize)).split('\n').filter(Boolean);
        if (!conflicts.length) throw error;
      }
    }
    return { ...next, previousId, previousSourceHash: original.hash, conflicts, reused: false, requiresEvaluation: true };
  }
  async reassess(taskId: string, id: string, revisionId: string, input: { evaluator: { path: string; hash: string }; criteria: ChangeCriteria[]; evaluations: string[]; reason: string }, signal: AbortSignal, authorize: () => Promise<boolean>) {
    if (!uuid.test(taskId) || !uuid.test(revisionId) || !input.reason.trim() || !input.criteria.length ||
        new Set(input.criteria.map(item => item.id)).size !== input.criteria.length || !input.evaluations.length || new Set(input.evaluations).size !== input.evaluations.length) throw new Error('Describe the revised criteria and select distinct retained evaluations.');
    const prior = await this.inspect(id), samples = input.evaluations.map(id => {
      const sample = prior.evaluations.find(value => value.id === id);
      if (!sample || !sample.artifacts.length) throw new Error('Reassessment requires retained observed artifacts.');
      return sample;
    });
    const evaluator = await new WorkspaceFiles(join(this.directory, 'workspaces', taskId)).verifiedBytes(input.evaluator.path, input.evaluator.hash, signal);
    if (!await authorize()) throw new Error('Stopped before saving revised criteria.'); signal.throwIfAborted();
    const directory = join(this.path(id), `criteria-${revisionId}`); await mkdir(directory);
    const revision = { id: revisionId, createdAt: new Date().toISOString(), reason: input.reason, criteria: input.criteria, evaluatorHash: hash(evaluator),
      samples: samples.map(sample => ({ evaluationId: sample.id, sourceHash: sample.sourceHash, artifactsHash: hash(JSON.stringify(sample.artifacts)), oldChecks: sample.checks, artifacts: sample.artifacts })) };
    await immutable(join(directory, 'criteria.json'), JSON.stringify(revision));
    await immutable(join(directory, 'evaluator.mjs'), evaluator);
    const reports = [];
    for (const sample of revision.samples) {
      signal.throwIfAborted();
      const execution = await this.processes.run({ attempt: randomUUID(), executable: this.nodeExecutable, arguments: [join(directory, 'evaluator.mjs')], cwd: directory, environment: processEnvironment(this.directory), desktop: 'isolated',
        input: Buffer.from(JSON.stringify({ protocol: 1, criteria: input.criteria, artifacts: sample.artifacts })) }, signal, authorize);
      let checks: ChangeObservation['checks'] = [], error: string | undefined;
      try {
        if (execution.outcome !== 'exited' || execution.exitCode !== 0 || execution.truncated || !execution.released) throw new Error('The revised evaluator did not return a complete judgment.');
        if (hash(await readFile(join(directory, 'evaluator.mjs'))) !== revision.evaluatorHash) throw new Error('The revised evaluator changed.');
        const result = JSON.parse(execution.stdout);
        checks = observation({ checks: result.checks, artifacts: sample.artifacts }, input.criteria).checks;
      } catch (failure) { error = failure instanceof Error ? failure.message : 'Invalid reassessment.'; }
      const report = { evaluationId: sample.evaluationId, artifactsHash: sample.artifactsHash, oldChecks: sample.oldChecks, checks, execution, error };
      await immutable(join(directory, `${sample.evaluationId}.json`), JSON.stringify(report)); reports.push(report);
      if (!execution.released || signal.aborted) break;
    }
    return { revision, reports, released: reports.every(report => report.execution.released), complete: reports.length === samples.length && reports.every(report => !report.error) };
  }
  async evaluate(id: string, evaluationId: string, side: 'baseline' | 'candidate', signal: AbortSignal, authorize: () => Promise<boolean>) {
    if (!uuid.test(evaluationId) || !['baseline', 'candidate'].includes(side)) throw new Error('Invalid evaluation request.');
    const { proposal } = await this.inspect(id), workspace = join(proposal.workspace, side), directory = this.path(id);
    if (await this.git(workspace, ['ls-files', '--unmerged'], signal, authorize)) throw new Error('Resolve the candidate merge conflicts and stage the resolved files before evaluating.');
    if (side === 'baseline' && ((await this.git(workspace, ['rev-parse', 'HEAD'], signal, authorize)) !== proposal.baselineCommit || await this.git(workspace, ['status', '--porcelain'], signal, authorize))) throw new Error('The baseline changed. Preserve the original baseline before comparing.');
    if (side === 'candidate') await prepareLocalSourcePatches(this.directory, proposal, this.processes, signal, authorize,this.nodeExecutable);
    const before = await this.source(workspace, signal, authorize);
    // Refuse reused evaluation identities before executing anything.
    const reservation = await open(join(directory, `evaluation-${evaluationId}.started`), 'wx'); await reservation.close();
    const result = await this.processes.run({ attempt: evaluationId, executable: this.nodeExecutable, arguments: [join(directory, 'evaluator.mjs')], cwd: workspace, environment: processEnvironment(this.directory), desktop: 'isolated',
      input: Buffer.from(JSON.stringify({ protocol: 1, criteria: proposal.criteria, side, baselineCommit: proposal.baselineCommit })) }, signal, authorize);
    const evaluation: ChangeEvaluation = { version: 1, id: evaluationId, proposalId: id, createdAt: new Date().toISOString(), side, sourceHash: before.hash,
      evaluatorHash: proposal.evaluator.hash, outcome: result.released ? result.outcome === 'cancelled' ? 'cancelled' : 'failed' : 'uncertain', released: result.released,
      checks: [], artifacts: [], stdout: result.stdout, stderr: result.stderr,
      ...(result.desktop ? { executionDesktop: { mode: 'isolated' as const, geometryScope: 'private-desktop' as const, ownerPlacementVerified: false as const } } : {}) };
    try {
      if (result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated || !result.released) throw new Error(result.error ?? 'The evaluator did not finish with a complete result.');
      const after = await this.source(workspace, signal, authorize);
      if (before.hash !== after.hash) throw new Error('Source changed during evaluation. This result cannot qualify that candidate.');
      if (hash(await readFile(join(directory, 'evaluator.mjs'))) !== proposal.evaluator.hash) throw new Error('The evaluator changed during execution.');
      const observed = observation(JSON.parse(result.stdout), proposal.criteria);
      evaluation.checks = observed.checks; evaluation.artifacts = observed.artifacts;
      evaluation.outcome = proposal.criteria.every(criterion => !criterion.required || observed.checks.find(check => check.id === criterion.id)!.passed) ? 'passed' : 'failed';
    } catch (error) {
      evaluation.error = error instanceof Error ? error.message : 'Invalid evaluation result.';
      if (error instanceof ChangeExecutionError && !error.released) { evaluation.released = false; evaluation.outcome = 'uncertain'; }
      else if (signal.aborted) evaluation.outcome = 'cancelled';
    }
    await immutable(join(directory, `source-${evaluationId}.json`), JSON.stringify(before));
    await immutable(join(directory, `evaluation-${evaluationId}.json`), JSON.stringify(evaluation));
    return evaluation;
  }
}
