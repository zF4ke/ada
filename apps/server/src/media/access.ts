import { resolve } from 'node:path';

type Waiter = { write: boolean; start(): void };
type Access = { readers: number; writing: boolean; queue: Waiter[] };
const directories = new Map<string, Access>();

/** Settings changes wait for dispatched media requests using the previous account. */
export async function mediaAccess<T>(directory: string, write: boolean, action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const key = resolve(directory).toLowerCase();
  let access = directories.get(key);
  if (!access) { access = { readers: 0, writing: false, queue: [] }; directories.set(key, access); }
  const current = access;
  function drain() {
    if (current.writing) return;
    while (current.queue.length) {
      const next = current.queue[0]!;
      if (next.write && current.readers) return;
      current.queue.shift();
      if (next.write) current.writing = true; else current.readers++;
      next.start();
      if (next.write) return;
    }
  }
  await new Promise<void>((resolve, reject) => {
    const cancel = () => {
      const index = current.queue.indexOf(waiter);
      if (index < 0) return;
      current.queue.splice(index, 1); drain();
      if (!current.writing && !current.readers && !current.queue.length) directories.delete(key);
      reject(signal?.reason ?? new Error('Media operation stopped while waiting for settings.'));
    };
    const waiter = { write, start: () => { signal?.removeEventListener('abort', cancel); resolve(); } };
    current.queue.push(waiter);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel(); else drain();
  });
  try { return await action(); }
  finally {
    if (write) current.writing = false; else current.readers--;
    drain();
    if (!current.writing && !current.readers && !current.queue.length) directories.delete(key);
  }
}
