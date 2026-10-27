import { lstat, readFile, readdir, realpath, statfs, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Task, TaskClaim } from '../../../../packages/protocol/src/work.ts';
import type { ChangeProposal, ChangeEvaluation } from '../../../../packages/protocol/src/self-change.ts';
import { protectedChanges } from './cleanup-protection.ts';
import { cleanupGitFor, removeDisposableWorktree, type CleanupGit } from './cleanup-worktree.ts';
import { pruneGeneratedCaches } from './cleanup-cache.ts';

export const candidateCleanupPolicy = { intervalMs: 2 * 60 * 1000, completedAgeMs: 2 * 60 * 1000,
  pressureAgeMs: 30 * 1000, minimumFreeBytes: 16 * 1024 ** 3, retainedActiveCandidates: 1 } as const;
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type CleanupTask = Pick<Task, 'id' | 'status' | 'intent' | 'updatedAt' | 'generation'> & { revision?: number };
export type CandidateCleanupResult = { removed: string[]; skipped: string[]; errors: string[]; pruned?: { id: string; paths: string[] }[] };

/** Bound disposable worktrees without discarding drafts or release provenance. */
export class CandidateCleanup {
  private readonly nextAt = new Map<string, number>();
  private running?: Promise<CandidateCleanupResult>;
  constructor(private readonly directory: string, private readonly git: CleanupGit = cleanupGitFor(directory), private readonly now = () => Date.now(),
    private readonly pressure = async () => { const space = await statfs(directory); return space.bavail * space.bsize < candidateCleanupPolicy.minimumFreeBytes; }) {}
  due() { return !this.running && this.now() >= (this.nextAt.get('') ?? 0); }
  async run(tasks: CleanupTask[], authorize: (taskId: string) => Promise<boolean>, owned?: TaskClaim): Promise<CandidateCleanupResult> {
    if (owned) {
      const changes = await lstat(join(this.directory, 'workspaces', owned.taskId, 'changes')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!changes?.isDirectory() || changes.isSymbolicLink()) return { removed: [], skipped: [], errors: [] };
    }
    if (this.running) return owned ? this.running.then(() => this.run(tasks, authorize, owned)) : this.running;
    const scope = owned?.taskId ?? '';
    if (this.now() < (this.nextAt.get(scope) ?? 0)) return Promise.resolve({ removed: [], skipped: [], errors: [] });
    this.nextAt.set(scope, this.now() + candidateCleanupPolicy.intervalMs);
    this.running = this.clean(tasks, authorize, owned).catch(() => ({ removed: [], skipped: [], errors: ['Candidate cleanup was skipped because retained state could not be verified.'] }))
      .finally(() => { this.running = undefined; });
    return this.running;
  }
  private async clean(tasks: CleanupTask[], authorize: (taskId: string) => Promise<boolean>, owned?: TaskClaim): Promise<CandidateCleanupResult> {
    const result: CandidateCleanupResult = { removed: [], skipped: [], errors: [] }, protectedIds = await protectedChanges(this.directory);
    const root = resolve(this.directory, 'self-changes');
    const ids = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const proposals = await Promise.all(ids.filter(id => uuid.test(id)).map(async id => {
      try { return JSON.parse(await readFile(join(root, id, 'proposal.json'), 'utf8')) as ChangeProposal; } catch { return undefined; }
    }));
    const newest = new Set<string>();
    for (const task of tasks) {
      const ordered = proposals.filter((proposal): proposal is ChangeProposal => !!proposal && proposal.taskId === task.id)
        .sort((a, b) => (Date.parse(b.createdAt) || Infinity) - (Date.parse(a.createdAt) || Infinity));
      for (const proposal of ordered.slice(0, candidateCleanupPolicy.retainedActiveCandidates)) newest.add(proposal.id);
    }
    const pressure = await this.pressure().catch(() => false);
    for (const id of ids.filter(id => uuid.test(id))) {
      try {
        const metadata = join(root, id), proposal = JSON.parse(await readFile(join(metadata, 'proposal.json'), 'utf8')) as ChangeProposal;
        for (const path of [root, metadata]) {
          const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked candidate metadata.');
        }
        const task = tasks.find(task => task.id === proposal.taskId), workspace = resolve(this.directory, 'workspaces', proposal.taskId, 'changes', id);
        if (proposal.id !== id || !uuid.test(proposal.taskId) || resolve(proposal.workspace) !== workspace) throw new Error('Invalid candidate path.');
        const terminal = task && ['completed', 'failed', 'stopped'].includes(task.status);
        const age = this.now() - Date.parse(terminal ? task.updatedAt : proposal.createdAt);
        const grace = terminal && pressure ? candidateCleanupPolicy.pressureAgeMs : candidateCleanupPolicy.completedAgeMs;
        const stopped = task?.status === 'stopped' && task.intent === 'stop';
        const ownsGeneration = !!task && owned?.taskId === task.id && owned.generation === task.generation && owned.revision === task.revision;
        if (!task || (!stopped && (!Number.isFinite(age) || age < grace)) || (!terminal && newest.has(id)) || task.generation && !ownsGeneration || protectedIds.has(id)) { result.skipped.push(id); continue; }
        const names = await readdir(metadata), reports = await Promise.all(names.filter(name => /^evaluation-[a-f0-9-]+\.json$/.test(name)).map(async name => JSON.parse(await readFile(join(metadata, name), 'utf8')) as ChangeEvaluation));
        if (reports.some(report => !report.released) || names.some(name => /^evaluation-[a-f0-9-]+\.started$/.test(name) && !reports.some(report => `evaluation-${report.id}.started` === name))) { result.skipped.push(id); continue; }
        for (const path of [resolve(this.directory), resolve(this.directory, 'workspaces'), resolve(this.directory, 'workspaces', proposal.taskId), resolve(workspace, '..'), workspace]) {
          const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked cleanup parent.');
        }
        if (!await authorize(task.id) || (await protectedChanges(this.directory)).has(id)) { result.skipped.push(id); continue; }
        const safe = async () => !(await protectedChanges(this.directory)).has(id) && await authorize(task.id);
        const dispose = async (side: 'baseline' | 'candidate', remove: boolean) => {
          return removeDisposableWorktree(proposal.repository, workspace, side, proposal.baselineCommit, id, this.git, safe, remove);
        };
        const eligible = await Promise.all((['baseline', 'candidate'] as const).map(side => dispose(side, false).catch(() => false)));
        if (eligible.some(value => !value)) {
          const paths = await pruneGeneratedCaches(workspace, this.git, safe).catch(() => { result.errors.push(id); return []; });
          if (paths.length) (result.pruned ??= []).push({ id, paths });
          result.skipped.push(id); continue;
        }
        let removed = true;
        for (const side of ['baseline', 'candidate'] as const) {
          removed = await dispose(side, true) && removed;
          if (!removed) break;
        }
        if (removed) {
          await writeFile(join(metadata, 'workspace-cleaned.json'), JSON.stringify({ version: 1, cleanedAt: new Date(this.now()).toISOString(), retained: ['proposal', 'evaluations', 'evaluator', 'source commits'] }), { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
          result.removed.push(id);
        } else result.skipped.push(id);
      } catch { result.errors.push(id); }
    }
    return result;
  }
}
