import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WindowsProcess, ProcessRequest } from './process.ts';

export const screenBriefPolicy = { cleanupTimeoutMs: 6000 };

/** Cancellation gives the native helper a bounded chance to return focus before job cleanup. */
export async function runBriefScreen(processes: WindowsProcess, request: ProcessRequest, directory: string, taskId: string,
  input: object, signal: AbortSignal, authorize: () => Promise<boolean>) {
  const folder = join(directory, 'workspaces', taskId, '.ada-input');
  await mkdir(folder, { recursive: true });
  const marker = join(folder, `${request.attempt}.cancel`);
  let cancellation: Promise<void> | undefined, cancellationFailed = false;
  const cancel = () => { cancellation ??= writeFile(marker, '').catch(() => { cancellationFailed = true; }); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const result = await processes.run({ ...request, input: Buffer.from(JSON.stringify({ ...input, mode: 'brief', cancelFile: marker })) },
      AbortSignal.timeout(screenBriefPolicy.cleanupTimeoutMs), async () => !signal.aborted && await authorize());
    await cancellation;
    return { ...result, cancellationFailed };
  } finally {
    signal.removeEventListener('abort', cancel);
    await cancellation;
    await rm(marker, { force: true }).catch(() => {});
  }
}
