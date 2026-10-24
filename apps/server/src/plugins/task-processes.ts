import { AsyncLocalStorage } from 'node:async_hooks';
import { WindowsProcess, type OwnedProcess } from '../work/process.ts';

const scope = new AsyncLocalStorage<WindowsProcess>();
export const currentPluginTaskProcesses = () => scope.getStore();
export function withPluginTaskProcesses<T>(base: WindowsProcess, record: (id: string) => Promise<void>, operation: () => Promise<T>) {
  class Tracked extends WindowsProcess {
    constructor(private readonly owner: WindowsProcess) { super(); }
    override get runtimeDirectory() { return this.owner.runtimeDirectory; }
    override async run(...args: Parameters<WindowsProcess['run']>) { await record(args[0].attempt); return this.owner.run(...args); }
    override start(): OwnedProcess { throw new Error('Tracked library processes must record ownership through async run.'); }
    override withOutputLimit(bytes: number): WindowsProcess { return new Tracked(this.owner.withOutputLimit(bytes)); }
    override probeReleased(id: string) { return this.owner.probeReleased(id); }
  }
  return scope.run(new Tracked(base), operation);
}
