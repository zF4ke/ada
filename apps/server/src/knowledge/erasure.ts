import type { Persistence } from '../persistence.ts';
import { KnowledgeAssets } from './assets.ts';

/** Resumes committed local file erasure before inference starts after a restart. */
export async function finishKnowledgeErasure(persistence: Persistence, dataDirectory: string) {
  const assets = new KnowledgeAssets(dataDirectory, persistence);
  const results: { id: string; complete: boolean }[] = [];
  for (const job of await persistence.pendingDeletionFiles()) {
    let error: string | null = null;
    try { for (const hash of job.plan.assetHashes) await assets.remove(hash); }
    catch { error = 'Some managed files could not be removed. Local deletion is incomplete.'; }
    const complete = await persistence.finishDeletionFiles(job.id, error);
    results.push({ id: job.id, complete });
  }
  return results;
}
