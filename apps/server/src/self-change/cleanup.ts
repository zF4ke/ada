import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import type { ChangeProposal, ChangeEvaluation } from '../../../../packages/protocol/src/self-change.ts';
import { protectedChanges } from './cleanup-protection.ts';
import { cleanupGitFor, removeDisposableWorktree, type CleanupGit } from './cleanup-worktree.ts';
import { removeOrphanedWorktree } from './cleanup-orphan.ts';

export const candidateCleanupPolicy = { intervalMs: 24 * 60 * 60 * 1000, completedAgeMs: 24 * 60 * 60 * 1000 } as const;
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type CleanupTask = Pick<Task, 'id' | 'status' | 'intent' | 'updatedAt' | 'generation'>;
export type CandidateCleanupResult = { removed: string[]; skipped: string[]; errors: string[] };

/** Daily disposal of completed or stopped snapshots. Evaluation records and commits remain retained. */
export class CandidateCleanup {
  private nextAt = 0;
  private running?: Promise<CandidateCleanupResult>;
  constructor(private readonly directory: string, private readonly git: CleanupGit = cleanupGitFor(directory), private readonly now = () => Date.now()) {}
  run(tasks: CleanupTask[], authorize: (taskId: string) => Promise<boolean>): Promise<CandidateCleanupResult> {
    if (this.running) return this.running;
    if (this.now() < this.nextAt) return Promise.resolve({ removed: [], skipped: [], errors: [] });
    this.nextAt = this.now() + candidateCleanupPolicy.intervalMs;
    this.running = this.clean(tasks, authorize).catch(() => ({ removed: [], skipped: [], errors: ['Candidate cleanup was skipped because retained state could not be verified.'] }))
      .finally(() => { this.running = undefined; });
    return this.running;
  }
  private async clean(tasks: CleanupTask[], authorize: (taskId: string) => Promise<boolean>): Promise<CandidateCleanupResult> {
    const result: CandidateCleanupResult = { removed: [], skipped: [], errors: [] }, protectedIds = await protectedChanges(this.directory);
    const root = resolve(this.directory, 'self-changes');
    const ids = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const id of ids.filter(id => uuid.test(id))) {
      try {
        const metadata = join(root, id), proposal = JSON.parse(await readFile(join(metadata, 'proposal.json'), 'utf8')) as ChangeProposal;
        for (const path of [root, metadata]) {
          const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked candidate metadata.');
        }
        const task = tasks.find(task => task.id === proposal.taskId), workspace = resolve(this.directory, 'workspaces', proposal.taskId, 'changes', id);
        if (proposal.id !== id || !uuid.test(proposal.taskId) || resolve(proposal.workspace) !== workspace) throw new Error('Invalid candidate path.');
        const discardDraft = task?.status === 'stopped' && task.intent === 'stop';
        const oldCompletion = task?.status === 'completed' && Number.isFinite(Date.parse(task.updatedAt)) && this.now() - Date.parse(task.updatedAt) >= candidateCleanupPolicy.completedAgeMs;
        if (!task || (!discardDraft && !oldCompletion) || task.generation || protectedIds.has(id)) { result.skipped.push(id); continue; }
        const names = await readdir(metadata), reports = await Promise.all(names.filter(name => /^evaluation-[a-f0-9-]+\.json$/.test(name)).map(async name => JSON.parse(await readFile(join(metadata, name), 'utf8')) as ChangeEvaluation));
        if (reports.some(report => !report.released) || names.some(name => /^evaluation-[a-f0-9-]+\.started$/.test(name) && !reports.some(report => `evaluation-${report.id}.started` === name))) { result.skipped.push(id); continue; }
        for (const path of [resolve(this.directory), resolve(this.directory, 'workspaces'), resolve(this.directory, 'workspaces', proposal.taskId), resolve(workspace, '..'), workspace]) {
          const stat = await lstat(path); if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked cleanup parent.');
        }
        if (!await authorize(task.id) || (await protectedChanges(this.directory)).has(id)) { result.skipped.push(id); continue; }
        const safe = async () => !(await protectedChanges(this.directory)).has(id) && await authorize(task.id);
        const dispose = async (side: 'baseline' | 'candidate', remove: boolean) => {
          if (discardDraft && await removeOrphanedWorktree(workspace, side, safe, remove)) return true;
          return removeDisposableWorktree(proposal.repository, workspace, side, proposal.baselineCommit, id, this.git, safe, remove, discardDraft);
        };
        const eligible = await Promise.all((['baseline', 'candidate'] as const).map(side => dispose(side, false)));
        if (eligible.some(value => !value)) { result.skipped.push(id); continue; }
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
