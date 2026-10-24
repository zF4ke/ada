import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginBrokerRequest, PluginModule, PluginWorkerContext, PluginWorkerRequest, PluginWorkerResponse } from '../../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { plainObject } from '../../../../packages/plugins/src/identity.ts';
import { pluginLimits } from '../../../../packages/plugins/src/manifest.ts';

/** Package code is trusted owner code. This worker provides lifecycle ownership, not a security sandbox. */
export async function runPluginWorker(packagePath: string) {
  const packageRoot = resolve(packagePath), package_ = await new PluginPackages(packageRoot).inspectFolder(packageRoot);
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; callId: string }>(), calls = new Map<string, AbortController>();
  let module: PluginModule | undefined, activated = false; const lifetime = new AbortController();
  const send = (value: unknown) => { const frame = JSON.stringify(value) + '\n'; if (Buffer.byteLength(frame) > pluginLimits.messageBytes) throw new Error('Plugin RPC response exceeds its limit.'); process.stdout.write(frame); };
  const context = (request: PluginWorkerRequest, controller: AbortController): PluginWorkerContext => ({ signal: AbortSignal.any([controller.signal, lifetime.signal]), ...request.context,
    broker(method, input) {
      if (controller.signal.aborted || lifetime.signal.aborted || !calls.has(request.id)) return Promise.reject(new Error('Plugin call is no longer active.'));
      const id = randomUUID(); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, callId: request.id }); try { send({ protocol: 1, broker: true, id, callId: request.id, method, input } satisfies PluginBrokerRequest); } catch (error) { pending.delete(id); reject(error); } });
    } });
  const invoke = async (request: PluginWorkerRequest) => {
    if (calls.has(request.id)) throw new Error('Duplicate plugin call ID.'); const controller = new AbortController(); calls.set(request.id, controller);
    try {
      const ctx = context(request, controller); let value: unknown;
      if (request.method === 'activate') {
        if (activated) throw new Error('Plugin worker is already activated.');
        const entry = package_.manifest.entries?.server;
        if (entry) {
          const imported = await import(pathToFileURL(join(packageRoot, entry)).href) as { default?: PluginModule };
          module = imported.default; if (!module || !plainObject(module.handlers)) throw new Error('Plugin entry must export its PluginModule as default.');
          if (!request.cleanup) {
            await module.activate?.(ctx);
            for (const hook of package_.manifest.contributes.hooks ?? []) if (hook.event === 'activate') { const handler = module.handlers[hook.handler]; if (!Object.hasOwn(module.handlers, hook.handler) || !handler) throw new Error('Missing activation hook handler.'); await handler(null, ctx); }
          }
        }
        activated = true; value = null;
      } else if (request.method === 'deactivate') {
        for (const [id, call] of calls) if (id !== request.id) call.abort();
        for (const hook of package_.manifest.contributes.hooks ?? []) if (hook.event === 'deactivate' && module && Object.hasOwn(module.handlers, hook.handler)) await module.handlers[hook.handler]?.(request.input, ctx);
        await module?.deactivate?.(ctx); activated = false; lifetime.abort(); value = null;
      } else {
        if (!activated || !module || !request.handler || !Object.hasOwn(module.handlers, request.handler)) throw new Error('Plugin handler is unavailable.');
        value = await module.handlers[request.handler]!(request.input, ctx);
      }
      if (!controller.signal.aborted) send({ protocol: 1, id: request.id, ok: true, value });
    } catch { if (!controller.signal.aborted) send({ protocol: 1, id: request.id, ok: false, error: 'Plugin handler failed. Inspect package diagnostics without exposing credentials.' }); }
    finally {
      calls.delete(request.id);
      for (const [id, broker] of pending) if (broker.callId === request.id) { pending.delete(id); broker.reject(new Error('Plugin invocation ended.')); }
    }
  };
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', line => {
    if (Buffer.byteLength(line) > pluginLimits.messageBytes) { lifetime.abort(); process.exitCode = 1; lines.close(); return; }
    let value: unknown; try { value = JSON.parse(line); } catch { lifetime.abort(); lines.close(); return; }
    if (!plainObject(value) || value.protocol !== 1) { lifetime.abort(); lines.close(); return; }
    if (typeof value.cancel === 'string') { calls.get(value.cancel)?.abort(); return; }
    if (typeof value.id !== 'string') { lifetime.abort(); lines.close(); return; }
    if (typeof value.ok === 'boolean') {
      const response = value as PluginWorkerResponse, request = pending.get(response.id); if (!request) return; pending.delete(response.id);
      if (response.ok) request.resolve(response.value); else request.reject(new Error(response.error ?? 'Plugin broker failed.')); return;
    }
    if (!plainObject(value.binding) || !['activate', 'invoke', 'prepare', 'recover', 'deactivate'].includes(String(value.method))) { lifetime.abort(); lines.close(); return; }
    void invoke(value as PluginWorkerRequest).catch(() => { lifetime.abort(); lines.close(); });
  });
  lines.on('close', () => { lifetime.abort(); for (const call of calls.values()) call.abort(); for (const request of pending.values()) request.reject(new Error('Plugin host disconnected.')); process.exitCode = 0; });
}

if (process.argv[2] && !process.argv[2].startsWith('--')) void runPluginWorker(process.argv[2]).catch(() => { process.stderr.write('Plugin worker startup failed.\n'); process.exitCode = 1; });
