import { basename, join, resolve } from 'node:path';
import type { PluginBinding, PluginBrokerRequest, PluginManifest } from '../../../../packages/protocol/src/plugins.ts';
import { withFileLock } from '../../../../packages/plugins/src/files.ts';
import { readPluginData, writePluginData } from './protected-state.ts';
import { canonical, digest, localId, plainObject } from '../../../../packages/plugins/src/identity.ts';
import type { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { PluginCredentials } from './credentials.ts';

export type PluginBrokerScope = { binding: PluginBinding; manifest: PluginManifest; signal: AbortSignal; authorize: () => Promise<boolean>; cleanup: boolean; phase?: 'prepare' | 'recover' | 'execute'; grants?: string[]; effect?: 'read' | 'write' | 'import' | 'credential'; taskId?: string; attemptId?: string; expectedStateRevision?: number; actionPurpose?: string };
export type PluginImportBroker = ((request: unknown, context: { binding: PluginBinding; taskId: string; attemptId: string; signal: AbortSignal; authorize: () => Promise<boolean>; phase: 'prepare' | 'recover' | 'execute'; importNamespaces: string[] }) => Promise<unknown>) & { settle?: (context: { taskId: string; attemptId: string }) => Promise<boolean> };
export class PluginBrokers {
  private secrets = new Set<string>(); private stateRoot: string;
  readonly credentials: PluginCredentials;
  constructor(directory: string, private readonly selections: PluginSelections, credentials?: PluginCredentials, private readonly imports?: PluginImportBroker, private readonly fetcher: typeof fetch = fetch) {
    const namespace = basename(selections.root) === 'desktop-plugins' ? 'desktop-plugins' : 'plugins';
    this.credentials = credentials ?? new PluginCredentials(directory, undefined, namespace); this.stateRoot = resolve(directory, namespace, 'state');
  }
  redact(value: unknown): unknown {
    if (typeof value === 'string') { let result = value; for (const secret of this.secrets) result = result.replaceAll(secret, '[redacted]'); return result; }
    if (Array.isArray(value)) return value.map(item => this.redact(item));
    if (plainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.redact(item)])); return value;
  }
  private remember(value: unknown) {
    if (typeof value === 'string' && value.length >= 8) this.secrets.add(value);
    else if (Array.isArray(value)) value.forEach(item => this.remember(item));
    else if (plainObject(value)) Object.values(value).forEach(item => this.remember(item));
  }
  private rememberCredential(manifest: PluginManifest, slot: string, value: unknown) {
    const fields = manifest.credentials?.find(item => item.slot === slot)?.secretFields;
    if (!fields) { this.remember(value); return; }
    for (const field of fields) { let item = value; for (const part of field.split('.')) item = plainObject(item) ? item[part] : undefined; this.remember(item); }
  }
  async settleImports(taskId: string, attemptId: string) { try { return await this.imports?.settle?.({ taskId, attemptId }) ?? true; } catch { return false; } }
  async call(method: PluginBrokerRequest['method'], input: unknown, scope: PluginBrokerScope): Promise<unknown> {
    scope.signal.throwIfAborted();
    if (!await scope.authorize()) throw new Error('Plugin operation authority was revoked.');
    await this.selections.requireBinding(scope.binding, [], scope.cleanup);
    if (scope.cleanup && method !== 'credential.disconnect') throw new Error('A revoked generation may only disconnect its credentials.');
    if (scope.cleanup && scope.actionPurpose !== 'disconnect') throw new Error('Lifecycle teardown cannot erase stored credentials. An explicit owner disconnect action is required.');
    if (!plainObject(input)) throw new Error('Plugin broker request must be an object.');
    const preparedImport = method === 'import.retain' && ['resource', 'stat'].includes(String(input.action));
    if (scope.phase && scope.phase !== 'execute' && !['credential.read', 'state.read', 'network.fetch'].includes(method) && !preparedImport) throw new Error('Preparation and recovery cannot perform new effects.');
    if (!scope.cleanup) {
      const writeNetwork = method === 'network.fetch' && typeof input.method === 'string' && !['GET', 'HEAD'].includes(input.method.toUpperCase());
      const grant = method === 'network.fetch' ? writeNetwork ? 'network.write' : 'network.read' : method === 'credential.disconnect' ? 'credential.write' : method === 'import.retain' ? 'knowledge.import' : method;
      if (scope.grants && !scope.grants.includes(grant)) throw new Error('The admitted plugin contribution did not request this broker grant.');
      await this.selections.requireBinding(scope.binding, [grant]);
    }
    if (method.startsWith('credential.')) {
      if (!localId(input.slot)) throw new Error('Invalid credential slot.');
      if (method === 'credential.read') { const value = await this.credentials.read(scope.manifest, input.slot); this.rememberCredential(scope.manifest, input.slot, value.value); return value; }
      const expected = input.expectedRevision;
      if (expected !== undefined && (!Number.isSafeInteger(expected) || Number(expected) < 0)) throw new Error('Invalid credential revision.');
      if (method === 'credential.disconnect') return this.credentials.disconnect(scope.manifest, input.slot, expected as number | undefined);
      if (method === 'credential.write') { if (expected === undefined) throw new Error('Saving credentials requires an expected revision.'); this.rememberCredential(scope.manifest, input.slot, input.value); return this.credentials.write(scope.manifest, input.slot, input.value, expected as number, async () => { scope.signal.throwIfAborted(); if (!await scope.authorize()) throw new Error('Credential write authority was revoked.'); await this.selections.requireBinding(scope.binding, ['credential.write']); }); }
    }
    if (method.startsWith('state.')) {
      if (!localId(input.slot)) throw new Error('Invalid plugin state slot.'); const path = join(this.stateRoot, digest(scope.manifest.id), input.slot + '.json');
      return withFileLock(path + '.lock', async () => {
        const prior = await readPluginData<{ revision: number; value: unknown }>(path) ?? { revision: 0, value: null };
        if (method === 'state.read') return prior;
        if (!Number.isSafeInteger(input.expectedRevision) || prior.revision !== input.expectedRevision || scope.expectedStateRevision !== undefined && prior.revision !== scope.expectedStateRevision) throw new Error('Plugin state changed. Refresh before saving.');
        if (Buffer.byteLength(canonical(input.value)) > 1_000_000) throw new Error('Plugin state exceeds its byte limit.');
        scope.signal.throwIfAborted(); await this.selections.requireBinding(scope.binding, []);
        const next = { revision: prior.revision + 1, value: input.value }; await writePluginData(path, next); return next;
      }, scope.signal);
    }
    if (method === 'import.retain') {
      if (!this.imports || !scope.taskId || !scope.attemptId) throw new Error('This plugin call has no admitted import context.');
      return this.imports(input, { binding: scope.binding, taskId: scope.taskId, attemptId: scope.attemptId, signal: scope.signal, authorize: scope.authorize, phase: scope.phase ?? 'execute', importNamespaces: scope.manifest.importNamespaces ?? [scope.manifest.id + '/'] });
    }
    if (method === 'network.fetch') {
      if (typeof input.url !== 'string') throw new Error('Invalid plugin network URL.'); const url = new URL(input.url);
      if (url.protocol !== 'https:' || url.username || url.password || !scope.manifest.network?.origins.includes(url.origin)) throw new Error('Plugin network origin is undeclared.');
      const method = typeof input.method === 'string' ? input.method.toUpperCase() : 'GET'; if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) throw new Error('Unsupported plugin network method.');
      if (scope.phase === 'prepare') throw new Error('Resource preparation cannot access external services.');
      if (scope.phase && scope.phase !== 'execute' && !['GET', 'HEAD'].includes(method)) throw new Error('Preparation and recovery cannot send external writes.');
      if (scope.actionPurpose === 'state' && !['GET', 'HEAD'].includes(method)) throw new Error('A state action cannot write to an external service.');
      if ((scope.effect === 'read' || scope.effect === 'credential') && !['GET', 'HEAD'].includes(method) && !scope.manifest.network?.credentialEndpoints?.includes(url.href)) throw new Error('This contribution can only write to declared credential endpoints.');
      const maximum = input.maximumBytes === undefined ? 2_000_000 : Number(input.maximumBytes), timeout = input.timeoutMs === undefined ? 30000 : Number(input.timeoutMs);
      if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 3_000_000 || !Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000) throw new Error('Invalid plugin network bounds.');
      if (input.body !== undefined && (typeof input.body !== 'string' || Buffer.byteLength(input.body) > 1_000_000)) throw new Error('Plugin request body exceeds its byte limit.');
      if (input.headers !== undefined && (!plainObject(input.headers) || Object.entries(input.headers).some(([key, value]) => typeof value !== 'string' || /[\r\n]/.test(key + value) || ['host', 'connection', 'content-length', 'cookie'].includes(key.toLowerCase())))) throw new Error('Invalid plugin request headers.');
      const signal = AbortSignal.any([scope.signal, AbortSignal.timeout(timeout)]);
      const response = await this.fetcher(url, { method, headers: input.headers as Record<string, string> | undefined, body: input.body as string | undefined, signal, redirect: 'manual', credentials: 'omit' });
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error('Plugin network redirects require an explicit request to another declared origin.'); }
      const parts: Buffer[] = []; let count = 0;
      if (response.body) for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) { signal.throwIfAborted(); count += bytes.length; if (count > maximum) throw new Error('Plugin network response exceeds its byte limit.'); parts.push(Buffer.from(bytes)); }
      const content = Buffer.concat(parts), encoding = input.encoding === 'base64' ? 'base64' : 'utf8';
      return { status: response.status, headers: Object.fromEntries([...response.headers].filter(([name]) => !['set-cookie', 'authorization', 'proxy-authorization'].includes(name.toLowerCase()))), body: content.toString(encoding), encoding };
    }
    throw new Error('Unknown plugin broker method.');
  }
}
