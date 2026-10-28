import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { dirname, join } from 'node:path';
import { access } from 'node:fs/promises';
import { OwnedStdio } from '../work/owned-stdio.ts';
import { buildIdentity } from '../build-identity.ts';
import { CodexCatalogError, prepareCodexCatalog } from './catalog.ts';

export type RpcObject = Record<string, unknown>;
export const record = (value: unknown): RpcObject => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Codex returned an invalid object.');
  return value as RpcObject;
};
export class CodexRpcError extends Error {
  constructor(readonly code: number, readonly detail?: string) { super(`Codex request failed (${code}).`); }
}
type Pending = { resolve(value: unknown): void; reject(error: Error): void; clear(): void };
type Launch = { executable: string; arguments: string[]; cwd: string; env?: NodeJS.ProcessEnv; owned?: boolean };

/** Supported app-server JSON-RPC over stdio. It does not read or export Codex credentials. */
export class CodexClient extends EventEmitter {
  private readonly child: ChildProcessWithoutNullStreams | OwnedStdio;
  private readonly pending = new Map<string, Pending>();
  private readonly inbound = new Set<string | number>();
  private sequence = 0;
  private buffer = '';
  private failure?: Error;
  private readonly exited: Promise<void>;
  private handler?: (method: string, params: RpcObject) => Promise<unknown>;
  private closing?: Promise<void>;
  private agent = '';
  get serverAgent() { return this.agent; }
  get releaseAttemptId() { return this.child instanceof OwnedStdio ? this.child.attemptId : undefined; }
  released() { return this.child instanceof OwnedStdio ? this.child.released() : this.child.exitCode !== null || this.child.signalCode !== null; }
  async confirmReleased() { return this.released() || this.child instanceof OwnedStdio && await this.child.confirmReleased(); }
  constructor(launch: Launch, private readonly cleanup?: () => Promise<unknown>, readonly catalog?: { identity: string; current(): Promise<boolean> }) {
    super();
    this.child = launch.owned ? new OwnedStdio(launch) : spawn(launch.executable, launch.arguments, { cwd: launch.cwd, env: launch.env, windowsHide: true, stdio: 'pipe' });
    const decoder = new StringDecoder('utf8');
    this.child.stdout.on('data', (bytes: Buffer) => {
      if (this.failure) return;
      try {
        this.buffer += decoder.write(bytes);
        let newline: number;
        while ((newline = this.buffer.indexOf('\n')) >= 0) {
          if (newline > 8_000_000) throw new Error('Codex protocol frame exceeded the limit.');
          const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
          if (line.trim()) this.receive(record(JSON.parse(line)));
        }
        if (this.buffer.length > 8_000_000) throw new Error('Codex protocol frame exceeded the limit.');
      } catch { this.fail(new Error('Codex sent an invalid protocol frame.')); this.child.kill(); }
    });
    // Drain diagnostics without copying account or request data into Ada's logs.
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.fail(new Error('Codex input closed.')));
    this.child.on('error', () => this.fail(new Error('Codex could not be started.')));
    this.exited = new Promise(resolve => this.child.once('close', () => { this.fail(new Error('Codex disconnected.')); resolve(); }));
  }
  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    for (const pending of this.pending.values()) { pending.clear(); pending.reject(error); }
    this.pending.clear(); this.emit('disconnect', error);
  }
  private send(message: RpcObject) {
    if (this.failure) throw this.failure;
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  private receive(message: RpcObject) {
    if (typeof message.method === 'string') {
      const params = message.params === undefined ? {} : record(message.params);
      if (message.id === undefined) { this.emit('notification', message.method, params); return; }
      if (typeof message.id !== 'string' && typeof message.id !== 'number') throw new Error('Invalid server request identity.');
      const id = message.id;
      if (this.inbound.has(id)) throw new Error('Repeated active server request identity.');
      if (!this.handler) { this.send({ id, error: { code: -32601, message: 'No handler for this server request.' } }); return; }
      this.inbound.add(id);
      void this.handler(message.method, params).then(result => {
        if (!this.failure) this.send({ id, result });
      }, () => {
        if (!this.failure) this.send({ id, error: { code: -32603, message: 'The client could not complete this request.' } });
      }).catch(() => {}).finally(() => this.inbound.delete(id));
      return;
    }
    if (typeof message.id !== 'string') throw new Error('Invalid response identity.');
    const pending = this.pending.get(message.id);
    if (!pending) return; // A request may have timed out; never attach its late result to another call.
    this.pending.delete(message.id); pending.clear();
    if (message.error !== undefined) {
      const error = record(message.error); pending.reject(new CodexRpcError(typeof error.code === 'number' ? error.code : -32603, typeof error.message === 'string' ? error.message.slice(0, 1000) : undefined));
    } else if ('result' in message) pending.resolve(message.result);
    else pending.reject(new Error('Codex response had no result.'));
  }
  onRequest(handler: (method: string, params: RpcObject) => Promise<unknown>) { this.handler = handler; }
  request(method: string, params: RpcObject = {}, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    if (options.signal?.aborted) return Promise.reject(new Error('Codex request cancelled before dispatch.'));
    const id = `ada-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      const stop = (message: string) => {
        const pending = this.pending.get(id); if (!pending) return;
        this.pending.delete(id); pending.clear(); reject(new Error(message));
      };
      const timer = setTimeout(() => stop('Codex request timed out; its dispatch outcome may be unknown.'), options.timeoutMs ?? 30_000);
      const abort = () => stop('Codex request cancelled; its dispatch outcome may be unknown.');
      options.signal?.addEventListener('abort', abort, { once: true });
      this.pending.set(id, { resolve, reject, clear: () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); } });
      try { this.send({ id, method, params }); } catch { stop('Codex request could not be written.'); }
    });
  }
  async initialize(signal?: AbortSignal) {
    const result = await this.request('initialize', { clientInfo: { name: 'ada', title: 'Ada', version: buildIdentity.version }, capabilities: { experimentalApi: true } }, { signal });
    signal?.throwIfAborted();
    const initialized = record(result); this.agent = typeof initialized.userAgent === 'string' ? initialized.userAgent : '';
    this.send({ method: 'initialized' }); return initialized;
  }
  close() {
    return this.closing ??= (async () => {
      if (!this.failure) this.child.stdin.end();
      const timer = setTimeout(() => this.child.kill(), 2000);
      try { await this.exited; } finally { clearTimeout(timer); await this.cleanup?.(); }
    })();
  }
}

type CodexCommand = Pick<Launch, 'executable' | 'arguments'>;
export async function resolveCodexCommand(installed: string, executables: string[], shims: string[], node: string,
  exists: (path: string) => Promise<boolean> = async path => { try { await access(path); return true; } catch { return false; } }): Promise<CodexCommand> {
  for (const executable of [installed, ...executables]) if (await exists(executable)) return { executable, arguments: [] };
  for (const shim of shims) {
    const entry = join(dirname(shim), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (await exists(entry)) return { executable: node, arguments: [entry] };
  }
  throw new Error('Codex is not installed.');
}
async function codexCommand(): Promise<CodexCommand> {
  const installed = join(process.env.LOCALAPPDATA ?? '', 'Programs/OpenAI/Codex/bin/codex.exe');
  const find = async (name: string) => {
    try {
      const result = await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/where.exe'), [name], { windowsHide: true });
      return result.stdout.trim().split(/\r?\n/).filter(Boolean);
    } catch { return []; }
  };
  return resolveCodexCommand(installed, await find('codex.exe'), await find('codex.cmd'), process.execPath);
}
export function launchCodex(cwd: string) { return launchConfiguredCodex(cwd, 'proposals'); }
export function launchPublicWebCodex(cwd: string, requestedModel?: string, signal?: AbortSignal) { return launchConfiguredCodex(cwd, 'public-web', requestedModel, signal); }
async function launchConfiguredCodex(cwd: string, scope: 'proposals' | 'public-web', requestedModel?: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const env = codexEnvironment(process.env);
  const command = await codexCommand();
  const launch = (configuration: string[]) => ({ executable: command.executable, arguments: [...command.arguments, '-c', 'model_provider="openai"', ...configuration, 'app-server', '--stdio'], cwd, env, owned: true });
  const prepare = () => prepareCodexCatalog(cwd, requestedModel, { codexHome: env.CODEX_HOME, scope });
  const duringLaunch = async <T>(client: CodexClient, action: () => Promise<T>) => {
    const abort = () => { void client.close(); };
    signal?.addEventListener('abort', abort, { once: true });
    try { signal?.throwIfAborted(); const result = await action(); signal?.throwIfAborted(); return result; }
    finally { signal?.removeEventListener('abort', abort); }
  };
  let catalog;
  try { catalog = await prepare(); }
  catch (error) {
    if (!(error instanceof CodexCatalogError) || error.reason !== 'missing') throw error;
    // Initial setup may need the CLI to fetch account model metadata. No turn runs here.
    const discovery = new CodexClient(launch([]));
    try { await duringLaunch(discovery, async () => { await discovery.initialize(signal); await discovery.request('model/list', { includeHidden: true }, { signal }); }); }
    finally { await discovery.close(); }
    catalog = await prepare();
  }
  const client = new CodexClient(launch(['-c', `model_catalog_json=${JSON.stringify(catalog.path)}`]), catalog.cleanup, catalog);
  try { await duringLaunch(client, () => client.initialize(signal)); return client; } catch (error) { await client.close(); throw error; }
}

/** Keep account location and network configuration, without inheriting another agent's live identity. */
export function codexEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([key]) => {
    const name = key.toUpperCase();
    return name !== 'OPENAI_API_KEY' && (!name.startsWith('CODEX_') || name === 'CODEX_HOME') && !name.startsWith('T3_') && !name.startsWith('T3CODE_');
  }));
}
