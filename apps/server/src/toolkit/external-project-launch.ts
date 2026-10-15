import { spawn } from 'node:child_process';
import { ExternalProjectCatalog } from './external-projects.ts';
import type { ExternalProjectResult } from '../../../../packages/protocol/src/external-projects.ts';

export type ProjectLauncher = (executable: string, arguments_: string[], cwd: string) => Promise<number | undefined>;
export const startIndependentProject: ProjectLauncher = (executable, arguments_, cwd) => new Promise((resolve, reject) => {
  const environment = { ...process.env }; delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, arguments_, { cwd, env: environment, detached: true, windowsHide: true, shell: false, stdio: 'ignore' });
  child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(child.pid); });
});
export async function launchExternalProject(directory: string, id: string, launch: ProjectLauncher = startIndependentProject): Promise<ExternalProjectResult> {
  const project = await new ExternalProjectCatalog(directory).project(id);
  if (!project.launcher || project.launchStatus !== 'available') throw new Error('The installed app is unavailable. Open its source folder to inspect build or installation instructions.');
  const { executable, arguments: arguments_, cwd } = project.launcher;
  const pid = await launch(executable, arguments_, cwd);
  return { status: 'launched', path: executable, ...(pid ? { pid } : {}) };
}
