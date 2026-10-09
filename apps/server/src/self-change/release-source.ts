import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceManifest } from './base.ts';
import { EngineState } from './engine-state.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';

const run = promisify(execFile);

/** Shared installers must contain every currently adopted source commit on the build PC. */
export async function requireIntegratedSource(repository: string, data: string, git = 'git', requireClean = false) {
  if (requireClean && (await run(git, ['status', '--porcelain'], { cwd: repository, windowsHide: true })).stdout.trim()) throw new Error('Commit the validated source before building a shared installer.');
  const adopted = [];
  for (const folder of ['runtime-releases', 'engine-releases']) {
    const selection = folder === 'engine-releases' ? await new EngineState(data).selection()
      : await readFile(join(data, folder, 'active.json'), 'utf8').then(text => JSON.parse(text) as { current: ReleaseReference | null })
        .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!selection?.current) continue;
    const manifest = await sourceManifest(data, folder, selection.current), commit = manifest.sourceCommit;
    if (!commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error(`The adopted ${folder} release has no source commit. Recover its evaluated source before building a shared installer.`);
    try { await run(git, ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: repository, windowsHide: true }); }
    catch {
      let equivalent = false;
      try {
        await run(git, ['cat-file', '-e', `${commit}^{commit}`], { cwd: repository, windowsHide: true });
        const cherry = (await run(git, ['cherry', 'HEAD', commit], { cwd: repository, windowsHide: true })).stdout.trim();
        const merges = (await run(git, ['rev-list', '--min-parents=2', `HEAD..${commit}`], { cwd: repository, windowsHide: true })).stdout.trim();
        equivalent = !merges && (!cherry || cherry.split('\n').every(line => line.startsWith('- ')));
      } catch { /* Missing commits cannot establish integration. */ }
      if (!equivalent) throw new Error(`Installer source is missing Ada's adopted commit ${commit}, proposal ${manifest.proposalId}. Merge or cherry-pick the evaluated candidate, resolve conflicts, and validate the combined source before releasing. Adopted merge commits require preserved merge ancestry. Candidate worktrees and owner data were preserved.`);
    }
    adopted.push({ release: selection.current.id, commit });
  }
  return adopted;
}
