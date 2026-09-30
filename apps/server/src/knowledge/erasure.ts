import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from './assets.ts';
import { lstat, realpath, rm } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { assertToolkitRunsReleased } from '../toolkit/runs.ts';

/** Resumes committed local file erasure before inference starts after a restart. */
export async function finishKnowledgeErasure(persistence: Persistence, dataDirectory: string) {
  const assets = new KnowledgeAssets(dataDirectory, persistence);
  const results: { id: string; complete: boolean }[] = [];
  for (const job of await persistence.pendingDeletionFiles()) {
    let error: string | null = null;
    try {
      await assertToolkitRunsReleased(dataDirectory, job.plan.taskIds);
      for (const hash of job.plan.assetHashes) await assets.remove(hash);
      const data = await realpath(dataDirectory), root = join(data, 'workspaces');
      const stat = await lstat(root).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
      if (stat) {
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Workspace storage cannot be a link.');
        for (const task of job.plan.taskIds) {
          if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(task)) throw new Error('Invalid task workspace identity.');
          const path = resolve(root, task), local = relative(root, path);
          if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('Workspace cleanup escaped Ada.');
          const target = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
          if (target?.isSymbolicLink()) throw new Error('Task workspace cannot be a link.');
          if (target) await rm(path, { recursive: true, force: true });
        }
      }
    }
    catch { error = 'Some managed files could not be removed. Local deletion is incomplete.'; }
    const complete = await persistence.finishDeletionFiles(job.id, error);
    results.push({ id: job.id, complete });
  }
  return results;
}
