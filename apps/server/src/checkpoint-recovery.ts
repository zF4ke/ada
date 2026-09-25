import { join } from 'node:path';
import type { Persistence } from './persistence.ts';
import type { Checkpoints } from './checkpoints.ts';
import { CommandError } from '../../../packages/protocol/src/index.ts';
import { KnowledgeAssets } from './knowledge/assets.ts';

export async function restoreMemory(checkpoints: Checkpoints, persistence: Persistence, directory: string, id: string, checkpointId: string) {
  const previous = await persistence.restoreReceipt(id);
  if (previous) {
    if (previous.checkpointId !== checkpointId) throw new CommandError('conflict', 'That restore identity refers to another checkpoint.');
    return previous;
  }
  const target = (await checkpoints.list()).find(point => point.id === checkpointId);
  if (!target?.checkpoint) throw new CommandError('invalid_input', 'Choose a verified checkpoint.');
  // Retention must not prune the selected point when creating the pre-restore copy.
  if (!target.pinned) await checkpoints.pin(checkpointId, true);
  try {
    await checkpoints.create();
    return await checkpoints.withVerified(checkpointId, async (path, checkpoint) => {
      const database = join(path, 'ada.sqlite'), plan = await persistence.restorePreview(database);
      const assets = new KnowledgeAssets(directory, persistence), signal = new AbortController().signal;
      for (const asset of plan.assets) {
        if (!checkpoint.assets.some(item => item.hash === asset.hash && item.bytes === asset.bytes)) throw new Error('A required asset is missing from the checkpoint.');
        await assets.stageFile(join(path, 'assets', asset.hash), signal);
      }
      return persistence.restoreCheckpoint(id, checkpointId, database);
    });
  } finally { if (!target.pinned) await checkpoints.pin(checkpointId, false); }
}
