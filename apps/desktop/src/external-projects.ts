import { readProjectIcon } from './project-icon.ts';
import { app, ipcMain, shell } from 'electron';
import { ExternalProjectCatalog } from '../../server/src/toolkit/external-projects.ts';
import { launchExternalProject } from '../../server/src/toolkit/external-project-launch.ts';
import { parseExternalProjectAction } from '../../../packages/protocol/src/external-projects.ts';

export function registerExternalProjects(directory: string, guard: (event: Electron.IpcMainInvokeEvent) => void) {
  const catalog = new ExternalProjectCatalog(directory);
  ipcMain.handle('ada:external-projects', async event => {
    guard(event);
    return Promise.all((await catalog.list()).map(async project => {
      const projectIcon = await readProjectIcon(project.sourceRoot);
      if (projectIcon) return { ...project, icon: projectIcon };
      if (project.launchStatus !== 'available' || !project.launcher) return project;
      try {
        const icon = await app.getFileIcon(project.launcher.executable, { size: 'normal' });
        return icon.isEmpty() ? project : { ...project, icon: icon.toDataURL() };
      } catch { return project; }
    }));
  });
  ipcMain.handle('ada:external-project-action', async (event, raw: unknown) => {
    guard(event); const action = parseExternalProjectAction(raw);
    if (action.action === 'launch') return launchExternalProject(directory, action.id);
    const project = await catalog.project(action.id);
    if (!project.sourceRoot || project.sourceStatus !== 'available') throw new Error('This project source folder is unavailable on this PC.');
    const error = await shell.openPath(project.sourceRoot);
    if (error) throw new Error(`The source folder could not be opened: ${error}`);
    return { status: 'opened', path: project.sourceRoot };
  });
}
