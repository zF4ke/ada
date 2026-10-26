import { AsyncLocalStorage } from 'node:async_hooks';
import type { PluginExecution, PluginWorkerContext } from '../../protocol/src/plugins.ts';

export type CredentialStorage = { read(): Promise<unknown | undefined>; write(value: unknown): Promise<void>; disconnect(): Promise<void> };

/** Broker authority stays attached to the invocation, including concurrent provider requests. */
export class InvocationServices {
  private readonly calls = new AsyncLocalStorage<PluginWorkerContext>();
  run<T>(context: PluginWorkerContext, operation: () => Promise<T>) { return this.calls.run(context, operation); }
  context() { const value = this.calls.getStore(); if (!value) throw new Error('No active plugin invocation.'); return value; }
  async broker(method: Parameters<PluginWorkerContext['broker']>[0], input: unknown) { return this.context().broker(method, input); }
  credentials(slot = 'account'): CredentialStorage {
    let revision: number | undefined;
    const load = async () => {
      const value = await this.broker('credential.read', { slot }) as { revision: number; value?: unknown; disconnected?: boolean };
      revision = value.revision; return value.disconnected ? undefined : value.value;
    };
    return { read: load,
      write: async value => { if (revision === undefined) await load(); const saved = await this.broker('credential.write', { slot, value, expectedRevision: revision }) as { revision: number }; revision = saved.revision; },
      disconnect: async () => { if (revision === undefined) await load(); const saved = await this.broker('credential.disconnect', { slot, expectedRevision: revision }) as { revision: number }; revision = saved.revision; } };
  }
  fetch: typeof fetch = async (input, init = {}) => {
    const context = this.context(); context.signal.throwIfAborted(); init.signal?.throwIfAborted();
    const request = input instanceof Request ? input : undefined;
    const headers = new Headers(request?.headers); new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    let body = init.body;
    if (body instanceof URLSearchParams) { if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8'); body = body.toString(); }
    if (body !== undefined && body !== null && typeof body !== 'string') throw new Error('Provider requests require a bounded text body.');
    const value = await context.broker('network.fetch', { url: request?.url ?? String(input), method: init.method ?? request?.method ?? 'GET', headers: Object.fromEntries(headers), ...(body ? { body } : {}), maximumBytes: 2_000_000, timeoutMs: 30000 }) as { status: number; headers: Record<string, string>; body: string; encoding: 'utf8' | 'base64' };
    context.signal.throwIfAborted(); init.signal?.throwIfAborted();
    return new Response(value.status === 204 || value.status === 205 || value.status === 304 ? null : Buffer.from(value.body, value.encoding === 'base64' ? 'base64' : 'utf8'), { status: value.status, headers: value.headers });
  };
}
export const success = (value: unknown): PluginExecution => ({ outcome: 'succeeded', released: true, value });
export function failure(error: unknown, signal: AbortSignal): PluginExecution {
  return { outcome: signal.aborted ? 'cancelled' : 'failed', released: true, value: { error: error instanceof Error ? error.message : 'The integration could not complete this action.' } };
}

export type { PluginModule, PluginWorkerContext, PluginExecution, PluginBinding } from '../../protocol/src/plugins.ts';
