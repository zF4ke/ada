import { atomicJson, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { dirname, join } from 'node:path';
import { readInstallJournal, recoverInstall, installJournalPath, installOwnerAlive } from './install-recovery.ts';

async function main() {
  const [data, id, nonce] = process.argv.slice(2);
  if (!data || !id || !nonce) throw new Error('Missing installer recovery identity.');
  await withFileLock(join(dirname(installJournalPath(data, id)), 'worker.lock'), async () => {
    const journal = await readInstallJournal(data, id);
    if (journal.nonce !== nonce) throw new Error('Installer recovery identity changed.');
    await atomicJson(join(dirname(installJournalPath(data, id)), 'worker-ready.json'), { nonce, pid: process.pid });
    let creationCheckedAt = 0;
    for (;;) {
      const current = await readInstallJournal(data, id);
      if (current.phase === 'confirmed' || current.phase === 'restored') return;
      const checkCreation = Date.now() - creationCheckedAt > 10_000;
      const alive = await installOwnerAlive(current, checkCreation); if (checkCreation) creationCheckedAt = Date.now();
      if (!alive) { await recoverInstall(data, id); return; }
      if (current.phase === 'blocked') return;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  });
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Installer recovery failed.'); process.exitCode = 1; });
