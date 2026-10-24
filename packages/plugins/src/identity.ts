import { createHash } from 'node:crypto';
import type { PluginRef } from '../../protocol/src/plugins.ts';

export const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
export const validDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const pluginId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,62}(?:\.[a-z][a-z0-9-]{0,62})+$/.test(value);
export const localId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value);
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object' && value) return '{' + Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => JSON.stringify(key) + ':' + canonical(item)).join(',') + '}';
  throw new Error('Plugin metadata must be JSON.');
}
export const samePlugin = (a: PluginRef, b: PluginRef) => a.id === b.id && a.version === b.version && a.digest === b.digest;
export function isBase64(value: string) {
  if (value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) return false;
  const padding = value.indexOf('='); return padding === -1 || value.length - padding <= 2 && value.slice(padding) === '='.repeat(value.length - padding);
}
export function packagePath(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 512 || value.includes('\\') || value.startsWith('/') || /[\x00-\x1f<>:"|?*]/.test(value)) throw new Error('Plugin paths must be portable relative file paths.');
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) throw new Error('Plugin path contains a forbidden Windows filename.');
  return value;
}
export function plainObject(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
export function keys(value: Record<string, unknown>, allowed: string[]) { if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error('Unknown plugin contract field.'); }
