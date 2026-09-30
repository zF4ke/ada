import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function assertHomeAvailable(directory: string) {
  let value: { version?: number; direction?: string; phase?: string };
  try { value = JSON.parse(await readFile(join(directory, 'home-migration.json'), 'utf8')) as typeof value; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  if (value.version !== 1 || !['incoming', 'outgoing'].includes(value.direction ?? '')) throw new Error('The home migration receipt is invalid. Keep the server stopped and inspect its transfer.');
  if (value.direction === 'outgoing') throw new Error('This server’s home was exported. Cancel the move in Settings before starting it here again.');
  if (value.phase !== 'complete') throw new Error('The home import was interrupted. Import the same transfer again to finish it before starting the server.');
}
