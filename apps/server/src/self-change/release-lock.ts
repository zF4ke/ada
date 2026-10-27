import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Admission and payload retirement share a process-lifetime lock. */
export async function withReleaseLock<T>(directory: string, operation: () => Promise<T>, waitMs = 5000): Promise<T> {
  const id = createHash('sha256').update((await realpath(directory)).toLowerCase()).digest('hex').slice(0, 24);
  const deadline = Date.now() + waitMs;
  for (;;) {
    const lock = createServer(socket => socket.destroy());
    try {
      await new Promise<void>((accept, reject) => { lock.once('error', reject); lock.listen(String.raw`\\.\pipe\ada-release-${id}`, accept); });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || Date.now() >= deadline) throw new Error('Code versions are being maintained. Try again shortly.');
      await delay(25); continue;
    }
    lock.unref();
    try { return await operation(); }
    finally { await new Promise<void>((accept, reject) => lock.close(error => error ? reject(error) : accept())); }
  }
}
