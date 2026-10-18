import { randomUUID } from 'node:crypto';

export type ScreenWindow = { window: string; pid: number; processStartedAt: string; executable: string; title: string; observedAt: string; minimized: boolean; desktop?: string };
/** Native window handles remain internal. Models select identities returned for their own task. */
export class ScreenWindowSelections {
  private readonly tasks = new Map<string, Map<string, ScreenWindow>>();
  replace(taskId: string, windows: ScreenWindow[]) {
    if (!Array.isArray(windows) || windows.some(window => !window || typeof window.window !== 'string' || !/^[0-9]+$/.test(window.window) ||
      !Number.isInteger(window.pid) || window.pid < 1 || typeof window.executable !== 'string' || !window.executable ||
      typeof window.title !== 'string' || !Number.isFinite(Date.parse(window.processStartedAt)) || !Number.isFinite(Date.parse(window.observedAt)))) throw new Error('Invalid native window inventory.');
    const selected = new Map(windows.map(window => [randomUUID(), window])); this.tasks.set(taskId, selected);
    return [...selected].map(([id, { title, executable, pid, minimized }]) => ({ id, title, executable, pid, minimized }));
  }
  get(taskId: string, id: unknown) {
    const selected = typeof id === 'string' ? this.tasks.get(taskId)?.get(id) : undefined;
    if (!selected) throw new Error('Choose a window ID from this task\'s latest screen_windows result.');
    return selected;
  }
  retainOnly(taskIds: Set<string>) { for (const id of this.tasks.keys()) if (!taskIds.has(id)) this.tasks.delete(id); }
}
