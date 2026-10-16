import { createServer, type Server } from 'node:net';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';

async function acquire(directory: string, purpose: string): Promise<Server> {
  const id = createHash('sha256').update((await realpath(directory)).toLowerCase()).digest('hex').slice(0, 24);
  const lock = createServer(socket => socket.destroy());
  try { await new Promise<void>((accept, reject) => { lock.once('error', reject); lock.listen(String.raw`\\.\pipe\ada-${purpose}-${id}`, accept); }); }
  catch { throw new Error(purpose === 'draft-writer' ? "Close Ada's client, or enable data protection from its General settings. Your draft was preserved." : 'Data protection is being changed in another Ada window. Wait for it to finish.'); }
  lock.unref(); return lock;
}
export const holdDraftWriter = (directory: string) => acquire(directory, 'draft-writer');
export async function withDraftWriterLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  const lock = await holdDraftWriter(directory);
  try { return await operation(); }
  finally { await new Promise<void>((accept, reject) => lock.close(error => error ? reject(error) : accept())); }
}
export async function withProtectionLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  const lock = await acquire(directory, 'protection');
  try { return await operation(); }
  finally { await new Promise<void>((accept, reject) => lock.close(error => error ? reject(error) : accept())); }
}
