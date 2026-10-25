import type { PluginManifest, PluginRef } from './plugins.ts';

export type UpdateSettings = { automatic: boolean; experimental: boolean };
export type AdaUpdate = { version: string; tag: string; notes: string; url: string; filename: string; downloadUrl: string; bytes: number; sha256: string; experimental: boolean; access?: 'github-cli' };
export type PluginUpdate = { id: string; name: string; host: 'server' | 'desktop'; hostId: string; local: boolean; generation: number; selected: boolean; current: PluginRef; version: string; catalog: string; sha256: string; bytes: number };
export type PluginUpdateReview = { id: string; update: PluginUpdate; manifest: PluginManifest; reference: PluginRef; enabled: boolean; currentGrants: string[] };
export type UpdateState = {
  revision: number; currentVersion: string; settings: UpdateSettings; checking: boolean; checkedAt?: string;
  ada?: AdaUpdate; plugins: PluginUpdate[]; errors: string[];
  download?: { version: string; bytes: number; total: number; ready: boolean; error?: string };
  activity?: { kind: 'ada-download' | 'ada-open' | 'plugin-download' | 'plugin-apply'; id?: string };
  pluginReview?: PluginUpdateReview;
};
