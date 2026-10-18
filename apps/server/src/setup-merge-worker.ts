import { join, resolve } from 'node:path';
import { startServer } from './http.ts';
import { prepareSetupMergeHome } from './setup-merge-home.ts';
import { writeStoredFile } from '../../../packages/security/src/files.ts';

async function main() {
  const owner = process.argv[2], directory = process.argv[3];
  if (!owner || !directory || resolve(owner) === resolve(directory)) throw new Error('The merge needs its own workspace.');
  const progress = (label: string) => process.stdout.write(JSON.stringify({ kind: 'progress', label }) + '\n');
  progress('Opening protected model settings');
  await prepareSetupMergeHome(owner, directory);
  progress('Starting the isolated Ada server');
  const server = await startServer(directory, { devices: false });
  progress('Connecting the merge workspace');
  await writeStoredFile(join(directory, 'connection.json'), Buffer.from(JSON.stringify(server.connection)));
  process.stdout.write(JSON.stringify({ kind: 'ready', connection: server.connection }) + '\n');
  process.stdin.resume();
  process.stdin.once('end', () => { void server.close().finally(() => process.exit()); });
}
main().catch(error => { process.stdout.write(JSON.stringify({ kind: 'failed', error: error instanceof Error ? error.message : 'The merge workspace could not start.' }) + '\n'); process.exit(1); });
