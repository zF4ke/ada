import { join, resolve, sep } from 'node:path';

export type AdaProcess = { Id: number; ParentId: number; Path: string | null; ElectronChild: boolean };

export function hasRunningInstalledAda(processes: AdaProcess[], target: string, setup: { pid: number; executable: string }) {
  const engines = resolve(target, '..', 'engine-releases').toLowerCase() + sep;
  const owned = new Set([setup.pid]), executable = setup.executable.toLowerCase();
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of processes) {
      if (!owned.has(candidate.Id) && owned.has(candidate.ParentId) && candidate.ElectronChild && candidate.Path?.toLowerCase() === executable) {
        owned.add(candidate.Id); changed = true;
      }
    }
  }
  return processes.some(candidate => !owned.has(candidate.Id) && candidate.Path &&
    (candidate.Path.toLowerCase() === join(target, 'Ada.exe').toLowerCase() || candidate.Path.toLowerCase().startsWith(engines) && candidate.Path.toLowerCase().endsWith(`${sep}ada.exe`)));
}
