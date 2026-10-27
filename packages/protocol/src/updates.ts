import type { PluginManifest, PluginRef } from './plugins.ts';

export type UpdateSettings = { automatic: boolean; experimental: boolean };
export type AdaUpdate = { version: string; tag: string; notes: string; url: string; filename: string; downloadUrl: string; bytes: number; sha256: string; experimental: boolean; access?: 'github-cli' };
export type PluginUpdate = { id: string; name: string; host: 'server' | 'desktop'; hostId: string; local: boolean; generation: number; selected: boolean; current: PluginRef; version: string; catalog: string; sha256: string; bytes: number };
export type PluginUpdateReview = { id: string; update: PluginUpdate; manifest: PluginManifest; reference: PluginRef; enabled: boolean; currentGrants: string[] };
export type PluginUpdateBatchReview = { id: string; items: PluginUpdateReview[] };
export type PluginUpdateProgress = { id: string; status: 'queued' | 'downloading' | 'checking' | 'ready' | 'failed' | 'cancelled'; bytes?: number; total?: number };
export type PluginUpdateOperation = { id: string; jobId: string; host: 'server' | 'desktop'; hostId: string; name: string; phase?: string; cancelling?: boolean };

/** Matching local parts share a row while keeping their distinct installation targets. */
export function groupPluginUpdates(updates: PluginUpdate[]): PluginUpdate[][] {
  const groups = new Map<string, PluginUpdate[]>();
  for (const update of updates) {
    const key = JSON.stringify([update.local ? 'local' : 'remote', update.local ? null : update.hostId, update.current.id, update.current.version, update.current.digest, update.version, update.catalog, update.sha256]);
    const group = groups.get(key) ?? [];
    group.push(update); groups.set(key, group);
  }
  return [...groups.values()];
}

export function pluginUpdateLocations(updates: PluginUpdate[]): string {
  const locations = new Set(updates.map(update => update.host === 'desktop' ? 'desktop' : update.local ? 'local server' : 'connected server'));
  const label = [...locations].join(' and ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}
export type UpdateState = {
  revision: number; currentVersion: string; settings: UpdateSettings; checking: boolean; checkedAt?: string;
  ada?: AdaUpdate; plugins: PluginUpdate[]; errors: string[];
  download?: { version: string; bytes: number; total: number; ready: boolean; error?: string };
  activity?: { kind: 'ada-download' | 'ada-open' | 'plugin-download' | 'plugin-apply' | 'plugins-download' | 'plugins-apply'; id?: string; completed?: number; total?: number; cancelling?: boolean };
  pluginOperations?: PluginUpdateOperation[];
  notice?: string;
  pluginReview?: PluginUpdateReview;
  pluginBatchReview?: PluginUpdateBatchReview;
  pluginProgress?: PluginUpdateProgress[];
};
