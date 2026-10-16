import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './security/database.ts';
import { createDataKey } from '../../../packages/security/src/data-key.ts';

async function main() {
  if (process.argv[2] === 'electron') {
    if (!process.versions.electron) throw new Error('Expected Electron.');
    console.log(JSON.stringify({ protocol: 1, electron: process.versions.electron })); return;
  }
  if (process.argv[2] !== 'node' || process.versions.electron) throw new Error('Expected standalone Node.');
  const supplied = process.argv[3];
  const directory = supplied ?? await mkdtemp(join(tmpdir(), 'Ada engine probe '));
  try {
    if (!supplied) { const key = await createDataKey(directory); key.fill(0); }
    // Load through the candidate's standalone runtime, including its native SQLite modules.
    const { startServer } = require('./runtime-entry.cjs') as typeof import('./runtime-entry.ts');
    const server = await startServer(directory, { suspended: true, probe: true });
    try {
      const response = await fetch(`http://127.0.0.1:${server.connection.port}/v1/health`, { headers: { Authorization: `Bearer ${server.connection.token}` } });
      if (!response.ok || (await response.json() as { instanceId: string }).instanceId !== server.connection.instanceId) throw new Error('Candidate health check failed.');
    } finally { await server.close(); }
    const database = openDatabase(join(directory, 'ada.sqlite'), { readonly: true });
    let schema: unknown;
    try { schema = database.pragma('user_version', { simple: true }); } finally { database.close(); }
    console.log(JSON.stringify({ protocol: 1, node: process.version, nativeStorage: true, storageProtection: 1, schema, existingDatabase: Boolean(supplied) }));
  } finally { if (!supplied) await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Engine startup failed.'); process.exitCode = 1; });
