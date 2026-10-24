import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { PluginBrokerRequest, PluginWorkerRequest, PluginWorkerResponse } from '../../../../packages/protocol/src/plugins.ts';
import { plainObject } from '../../../../packages/plugins/src/identity.ts';
import { pluginLimits } from '../../../../packages/plugins/src/manifest.ts';
import { WindowsProcess, processEnvironment, type OwnedProcess } from '../work/process.ts';
import type { PluginBrokerScope, PluginBrokers } from './brokers.ts';
import { PluginCallError, pluginFailureMessage, pluginAbortCode } from './errors.ts';

export interface PluginPeer {
  readonly processId: string;
  request(request: Omit<PluginWorkerRequest, 'protocol' | 'id'>, scope: PluginBrokerScope, timeoutMs?: number): Promise<unknown>;
  close(): Promise<boolean>;
}
type Pending = { resolve(value: unknown): void; reject(error: Error): void; scope: PluginBrokerScope; cleanup(): void };
/** Duplex traffic uses Ada's Windows job owner. A normal child process is not an OS sandbox. */
export class OwnedPluginPeer implements PluginPeer {
  readonly processId: string; private process?: OwnedProcess; private buffer = ''; private pending = new Map<string, Pending>(); private closed = false;
  private lifetime = new AbortController(); private startPromise?: Promise<void>;
  constructor(_directory: string, private readonly packagePath: string, private readonly brokers: PluginBrokers,
    private readonly processes = new WindowsProcess(), private readonly workerPath = join(__dirname, 'plugin-worker.cjs'), processId: string = randomUUID(), private readonly nodeExecutable = process.execPath) { this.processId = processId; }
  private async start() {
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      this.process = this.processes.start({ attempt: this.processId, executable: this.nodeExecutable, arguments: [resolve(this.workerPath), resolve(this.packagePath)], cwd: this.packagePath,
        environment: processEnvironment(), duplex: true, outputRetention: 'none' }, this.lifetime.signal, async () => !this.closed, (channel, chunk) => {
        if (channel !== 'stdout') return;
        this.buffer += chunk;
        if (Buffer.byteLength(this.buffer) > pluginLimits.messageBytes) { this.fail(new Error('Plugin RPC message exceeds its limit.')); return; }
        let newline: number;
        while ((newline = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1); if (!line.trim()) continue;
          let value: unknown; try { value = JSON.parse(line); } catch { this.fail(new Error('Plugin wrote invalid RPC output.')); return; }
          if (!plainObject(value) || value.protocol !== 1 || typeof value.id !== 'string') { this.fail(new Error('Invalid plugin RPC frame.')); return; }
          if (value.broker === true) { void this.broker(value as PluginBrokerRequest); continue; }
          const response = value as PluginWorkerResponse, pending = this.pending.get(response.id);
          if (!pending || typeof response.ok !== 'boolean') { this.fail(new Error('Unexpected or late plugin RPC response.')); return; }
          this.pending.delete(response.id); pending.cleanup(); if (response.ok) pending.resolve(response.value); else pending.reject(new PluginCallError('plugin_failed', pluginFailureMessage(new Error(typeof response.error === 'string' ? response.error : 'Plugin operation failed.'), value => this.brokers.redact(value))));
        }
      });
      void this.process.done.then(result => { this.closed = true; this.rejectAll(new PluginCallError('plugin_process_ended', pluginFailureMessage(new Error(result.error ?? 'Plugin process ended.'), value => this.brokers.redact(value)))); });
      await this.process.ready;
      if (!this.process.snapshot().started) throw new Error('Plugin worker failed to start.');
    })(); return this.startPromise;
  }
  private write(value: unknown) { const bytes = JSON.stringify(value) + '\n'; if (Buffer.byteLength(bytes) > pluginLimits.messageBytes) throw new Error('Plugin RPC request exceeds its limit.'); this.process!.write(bytes); }
  private async broker(request: PluginBrokerRequest) {
    const pending = this.pending.get(request.callId);
    try {
      if (!pending || pending.scope.signal.aborted || this.closed) throw new Error('Broker request belongs to an expired plugin call.');
      const value = await this.brokers.call(request.method, request.input, pending.scope);
      if (this.pending.get(request.callId) !== pending || pending.scope.signal.aborted) throw new Error('Broker request expired before completion.');
      this.write({ protocol: 1, id: request.id, ok: true, value });
    } catch (error) { if (!this.closed) { try { this.write({ protocol: 1, id: request.id, ok: false, error: pluginFailureMessage(error, value => this.brokers.redact(value)) }); } catch { this.fail(new Error('Plugin broker response failed.')); } } }
  }
  private rejectAll(error: Error) { for (const pending of this.pending.values()) { pending.cleanup(); pending.reject(error); } this.pending.clear(); }
  private fail(error: Error) { this.rejectAll(error); this.lifetime.abort(); this.process?.cancel(); }
  async request(request: Omit<PluginWorkerRequest, 'protocol' | 'id'>, scope: PluginBrokerScope, timeoutMs = 30000): Promise<unknown> {
    if (this.closed || scope.signal.aborted) throw new PluginCallError(scope.signal.aborted ? pluginAbortCode(scope.signal) : 'plugin_process_ended', 'Plugin worker call is stopped.');
    await new Promise<void>((resolve, reject) => {
      const stop = () => { const code = scope.signal.aborted ? pluginAbortCode(scope.signal) : 'plugin_timeout'; const error = new PluginCallError(code, code === 'plugin_cancelled' ? 'Plugin worker startup was cancelled.' : 'Plugin worker startup exceeded its time limit.'); cleanup(); this.fail(error); reject(error); };
      const timer = setTimeout(stop, timeoutMs), cleanup = () => { clearTimeout(timer); scope.signal.removeEventListener('abort', stop); };
      scope.signal.addEventListener('abort', stop, { once: true }); void this.start().then(() => { cleanup(); resolve(); }, error => { cleanup(); reject(error); });
      if (scope.signal.aborted) stop();
    });
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const abort = () => {
        if (!this.pending.has(id)) return;
        try { this.write({ protocol: 1, cancel: id }); } catch { /* Process teardown still follows cancellation. */ }
        const code = scope.signal.aborted ? pluginAbortCode(scope.signal) : 'plugin_timeout';
        this.pending.delete(id); cleanup(); reject(new PluginCallError(code, code === 'plugin_cancelled' ? 'Plugin operation was cancelled.' : 'Plugin operation exceeded its time limit.'));
        // Cancelled trusted code cannot be allowed to keep an old request running with host authority.
        this.fail(new PluginCallError(code, 'Plugin worker stopped after an interrupted call.'));
      };
      const cleanup = () => { clearTimeout(timer); scope.signal.removeEventListener('abort', abort); };
      timer = setTimeout(abort, timeoutMs); scope.signal.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { resolve, reject, scope, cleanup });
      try { this.write({ protocol: 1, id, ...request }); if (scope.signal.aborted) abort(); }
      catch (error) { this.pending.delete(id); cleanup(); reject(error); }
    });
  }
  async close() {
    this.closed = true; this.lifetime.abort(); this.process?.cancel(); this.rejectAll(new Error('Plugin worker was closed.'));
    if (!this.process) return true;
    return Promise.race([this.process.done.then(result => result.released), new Promise<boolean>(resolve => { const timer = setTimeout(() => resolve(false), 5000); timer.unref(); })]);
  }
}
