import { join } from 'node:path';
import type { Persistence } from '../persistence.ts';
import { WorkspaceFiles, type FileReference } from './files.ts';
import { imageMediaType } from './images.ts';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { DeliveredArtifact } from '../../../../packages/protocol/src/artifacts.ts';

/** Preview/export only a file the task actually delivered, with its recorded bytes. */
export async function deliveredArtifact(persistence: Pick<Persistence, 'work'>, directory: string, taskId: string, path: string): Promise<DeliveredArtifact> {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(taskId)) throw new CommandError('invalid_input', 'Invalid task.');
  const task = await persistence.work('task', taskId);
  const result = (task?.continuation as { result?: { files?: FileReference[] } } | null)?.result;
  const reference = result?.files?.find(file => file.path === path);
  if (!reference || task?.status !== 'completed') throw new CommandError('conflict', 'This file is no longer a delivered task result.');
  const bytes = await new WorkspaceFiles(join(directory, 'workspaces', taskId)).verifiedBytes(path, reference.hash);
  if (bytes.length !== reference.bytes) throw new CommandError('conflict', 'The delivered file changed.');
  const current = await persistence.work('task', taskId);
  if (current?.revision !== task.revision) throw new CommandError('conflict', 'The task changed while reading its result.');
  let mediaType = imageMediaType(bytes);
  if (!mediaType && bytes.subarray(0, 5).toString() === '%PDF-') mediaType = 'application/pdf';
  if (!mediaType && !bytes.includes(0)) {
    try { new TextDecoder('utf8', { fatal: true }).decode(bytes); mediaType = 'text/plain'; } catch { /* A binary file remains downloadable without running it. */ }
  }
  return { taskId, path, hash: reference.hash, bytes: bytes.length, mediaType: mediaType ?? 'application/octet-stream', base64: bytes.toString('base64'), files: result!.files };
}
