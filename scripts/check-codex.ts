import { launchCodex } from '../apps/server/src/codex/client.ts';
import { discoverCodex } from '../apps/server/src/codex/discovery.ts';

async function main() {
  const client = await launchCodex(process.cwd());
  try { console.log(JSON.stringify(await discoverCodex(client), null, 2)); }
  finally { await client.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Codex discovery failed.'); process.exitCode = 1; });
