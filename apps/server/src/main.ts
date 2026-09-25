import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, rename, unlink, realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { startServer } from './http.ts';
import { RuntimeHost } from './self-change/host.ts';

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error('A local data directory is required.');
  await mkdir(resolve(directory), { recursive: true });
  const dataDirectory = await realpath(resolve(directory));
  // The OS releases this ownership lock on process exit, including forced exit.
  // A stale PID/lock file can never authorize a second coordinator.
  const name = createHash('sha256').update(dataDirectory.toLowerCase()).digest('hex').slice(0, 24);
  const ownership = createServer(socket => socket.destroy());
  await new Promise<void>((accept, reject) => {
    ownership.once('error', reject);
    ownership.listen(String.raw`\\.\pipe\ada-${name}`, accept);
  });
  const descriptor = join(dataDirectory, 'connection.json');
  const host = new RuntimeHost(dataDirectory, startServer, async server => {
    const temporary = `${descriptor}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(server.connection), { mode: 0o600 });
    await rename(temporary, descriptor);
  });
  await host.start();
  const shutdown = async () => {
    await host.close();
    await unlink(descriptor).catch(() => undefined);
    ownership.close();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Server startup failed.'); process.exit(1); });
