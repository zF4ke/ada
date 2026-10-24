import { join, resolve } from 'node:path';
import type { PluginBinding, PluginExecution, PluginOwnerActionContext, PluginOwnerActionRecord } from '../../../../packages/protocol/src/plugins.ts';
import { withFileLock } from '../../../../packages/plugins/src/files.ts';
import { readPluginData, writePluginData } from './protected-state.ts';
import { canonical, digest } from '../../../../packages/plugins/src/identity.ts';

export class PluginOwnerActions {
  private readonly root: string;
  constructor(directory: string, namespace: 'plugins' | 'desktop-plugins' = 'plugins') { this.root = resolve(directory, namespace, 'owner-actions'); }
  async execute(binding: PluginBinding, action: string, input: unknown, context: PluginOwnerActionContext, operation: () => Promise<PluginExecution>) {
    if (!context.commandId || context.commandId.length > 200) throw new Error('Owner actions require a bounded stable command ID.');
    const path = join(this.root, digest(context.commandId) + '.json'), inputDigest = digest(canonical(input));
    // Hold the owned command lock through dispatch. A repeated request gets the retained result rather than a second effect.
    return withFileLock(path + '.lock', async () => {
      const previous = await readPluginData<PluginOwnerActionRecord>(path);
      if (previous) {
        if (previous.inputDigest !== inputDigest || previous.action !== action || canonical(previous.binding) !== canonical(binding)) throw new Error('This owner command ID already identifies another action.');
        if (previous.execution) return previous.execution;
        if (previous.sentAt) return { outcome: 'uncertain', released: false, value: { error: 'This owner action was dispatched before interruption. Inspect its result before issuing a new command.', effectMayHaveOccurred: true } } satisfies PluginExecution;
      }
      const record: PluginOwnerActionRecord = previous ?? { format: 1, commandId: context.commandId, binding, action, inputDigest, createdAt: new Date().toISOString(), sentAt: null };
      if (!await context.authorize() || context.signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Owner action authority was revoked before dispatch.' } } satisfies PluginExecution;
      await writePluginData(path, record); record.sentAt = new Date().toISOString(); await writePluginData(path, record);
      let execution: PluginExecution;
      try { execution = await operation(); }
      catch { execution = { outcome: 'uncertain', released: false, value: { error: 'Owner action interrupted after dispatch. Inspect external state before retrying.', effectMayHaveOccurred: true } }; }
      record.execution = execution; await writePluginData(path, record); return execution;
    }, context.signal);
  }
}
