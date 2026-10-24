import { useCallback, useEffect, useRef, useState } from 'react';
import type { PluginBinding, PluginExecution, PluginInstalled, PluginLibraryState, PluginManagementCommand } from '../../../../packages/protocol/src/plugins.ts';

export type PluginHost = 'server' | 'desktop';
export function pluginBinding(library: PluginLibraryState, item: PluginInstalled): PluginBinding | undefined {
  const selection = library.state.active.packages.find(entry => entry.enabled && entry.package.digest === item.reference.digest && entry.package.id === item.reference.id);
  return selection ? { package: item.reference, generation: library.state.active.generation, grantRevision: selection.grantRevision, releaseDigest: library.state.active.releaseDigest } : undefined;
}

/** Poll only an open library. Epoch changes discard old host state and in-flight replies. */
export function usePluginLibrary(host: PluginHost, visible: boolean) {
  const [library, setLibrary] = useState<PluginLibraryState>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const current = useRef(0), reading = useRef<Promise<void> | undefined>(undefined), mounted = useRef(true), actionRunning = useRef(false);
  const refresh = useCallback(async function read(force = false): Promise<void> {
    if (reading.current) { if (!force) return; await reading.current; return read(); }
    const revision = current.current;
    const request = (async () => {
      try { const state = await window.ada.plugins(host); if (mounted.current && revision === current.current) { setLibrary(state); setError(undefined); } }
      catch (failure) { if (mounted.current && revision === current.current) setError(failure instanceof Error ? failure.message : 'Could not read the plugin library.'); }
    })();
    reading.current = request;
    try { await request; } finally { if (reading.current === request) reading.current = undefined; }
  }, [host]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; current.current++; }; }, []);
  useEffect(() => { current.current++; setLibrary(undefined); setError(undefined); }, [host]);
  useEffect(() => {
    if (!visible) return;
    let epoch: number | undefined;
    const unsubscribe = window.ada.subscribe(state => {
      if (epoch === undefined) { epoch = state.connectionEpoch; return; }
      if (epoch !== state.connectionEpoch && host === 'server') { epoch = state.connectionEpoch; current.current++; setLibrary(undefined); setError(undefined); void refresh(); }
    });
    void window.ada.state().then(state => { if (epoch === undefined) epoch = state.connectionEpoch; }, () => undefined);
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [visible, host, refresh]);
  const command = useCallback(async (value: PluginManagementCommand) => {
    if (actionRunning.current) throw new Error('Wait for the current plugin change to finish.');
    actionRunning.current = true; setBusy(true); setError(undefined);
    const revision = ++current.current;
    try {
      if (!library) throw new Error('Read the current plugin host before making a change.');
      const result = await window.ada.pluginCommand(value, host, library.host.id);
      if (revision !== current.current) throw new Error('The selected plugin host changed. Refresh before continuing.');
      await refresh(true); return result;
    } catch (failure) {
      if (mounted.current && revision === current.current) setError(failure instanceof Error ? failure.message : 'The plugin change could not finish.');
      throw failure;
    } finally { actionRunning.current = false; if (mounted.current) setBusy(false); }
  }, [host, refresh, library]);
  return { library, error, busy, refresh, command };
}

export async function runPluginAction(binding: PluginBinding, id: string, args: Record<string, unknown>, expectedStateRevision?: number, host: PluginHost = 'server', expectedHostId?: string, commandId = crypto.randomUUID()) {
  const execution = await window.ada.pluginCommand({ kind: 'action', commandId, binding, action: id, arguments: args, expectedStateRevision }, host, expectedHostId) as PluginExecution;
  if (!execution || !['succeeded', 'failed', 'cancelled', 'uncertain'].includes(execution.outcome) || typeof execution.released !== 'boolean') throw new Error('The plugin returned an incompatible result.');
  if (execution.outcome !== 'succeeded' || !execution.released) {
    if (execution.outcome === 'uncertain' || !execution.released) throw new Error('The action may have been applied. Check its current state before trying again.');
    const error = execution.value && typeof execution.value === 'object' && 'error' in execution.value ? execution.value.error : undefined;
    throw new Error(typeof error === 'string' ? error : execution.outcome === 'cancelled' ? 'The plugin action was cancelled.' : 'The plugin action failed.');
  }
  return execution.value;
}
