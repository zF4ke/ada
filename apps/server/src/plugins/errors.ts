export type PluginFailureCode = 'plugin_failed' | 'plugin_cancelled' | 'plugin_timeout' | 'plugin_process_ended';
export class PluginCallError extends Error {
  constructor(readonly code: PluginFailureCode, message: string) { super(message); this.name = 'PluginCallError'; }
}
export const pluginAbortCode = (signal: AbortSignal): 'plugin_cancelled' | 'plugin_timeout' => signal.reason instanceof Error && signal.reason.name === 'TimeoutError' ? 'plugin_timeout' : 'plugin_cancelled';
/** Return bounded messages only. Stack traces and arbitrary thrown objects never enter retained diagnostics. */
export function pluginFailureMessage(error: unknown, redact: (value: string) => unknown = value => value): string {
  const messages: string[] = []; const seen = new Set<unknown>(); let current = error;
  for (let depth = 0; depth < 3 && current instanceof Error && !seen.has(current); depth++) {
    seen.add(current);
    try { const message = String(redact(current.message)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim(); if (message) messages.push(message.slice(0, 1536)); current = current.cause; }
    catch { break; }
  }
  return (messages.join(' Caused by: ') || 'Plugin operation failed.').slice(0, 2048).toWellFormed();
}
