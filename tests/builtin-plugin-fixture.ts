import { build } from 'esbuild';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { PluginManifest, PluginModule, PluginOperationContext, PluginWorkerRequest } from '../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import { PluginBrokers, type PluginBrokerScope } from '../apps/server/src/plugins/brokers.ts';
import { PluginCredentials } from '../apps/server/src/plugins/credentials.ts';
import { LocalTools, reservedWorkToolNames } from '../apps/server/src/work/tools.ts';
import { pluginImportBroker } from '../apps/server/src/work/plugin-imports.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { startServer } from '../apps/server/src/http.ts';

const bundles = new Map<string, Promise<Buffer>>();
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<{ default: PluginModule }>;
async function bundle(folder: string) {
  if (!bundles.has(folder)) bundles.set(folder, build({ entryPoints: [resolve('apps/server/src/plugins/builtin', folder, 'module.ts')], platform: 'node', target: 'node24', format: 'esm', bundle: true, write: false, logLevel: 'silent' }).then(result => Buffer.from(result.outputFiles[0]!.contents)));
  return bundles.get(folder)!;
}

/** HTTP tests select their server dependency explicitly, without requiring its desktop view in the build. */
export async function installBuiltinServerFixture(directory: string, server: Pick<Awaited<ReturnType<typeof startServer>>, 'pluginManager'>, folder: 'google-calendar' | 'discord') {
  const source = resolve('apps/server/src/plugins/builtin', folder), manifest = JSON.parse(await readFile(join(source, 'ada-plugin.json'), 'utf8')) as PluginManifest;
  manifest.version += '-http-fixture'; manifest.hosts = ['server']; manifest.entries = { server: 'server.mjs' }; manifest.enabledByDefault = false;
  delete manifest.contributes.views;
  const bytes = new Map<string, Buffer>([['server.mjs', await bundle(folder)]]);
  bytes.set('guidance.md', await readFile(join('resources/prompts/integrations', folder === 'google-calendar' ? 'google.md' : 'discord.md')));
  for (const path of ['brand.svg', 'BRAND-LICENSE']) bytes.set(path, await readFile(join(source, path)));
  manifest.files = [...bytes].map(([path, value]) => ({ path, bytes: value.length, sha256: digest(value) }));
  const signal = new AbortController().signal, installed = await new PluginPackages(directory).publish(manifest, bytes, { kind: 'local', path: source }, signal);
  const library = await server.pluginManager.library(), prior = library.state.active.packages.find(item => item.package.id === manifest.id);
  const changedGrants = !prior || canonical([...prior.grants].sort()) !== canonical([...manifest.grants].sort());
  await server.pluginManager.select(library.state.active.generation, [
    ...library.state.active.packages.filter(item => item.package.id !== manifest.id),
    { package: installed.reference, enabled: true, grants: manifest.grants, grantRevision: prior ? prior.grantRevision + Number(changedGrants) : 1 },
  ], signal);
  const ready = await server.pluginManager.library();
  if (ready.recovery) throw new Error('The explicit builtin HTTP fixture did not start: ' + ready.recovery.reason);
  return installed;
}

/** Runs the actual package bytes through the real registry and brokers, with fake provider transport. */
export async function builtinPluginFixture(directory: string, folder: 'google-calendar' | 'discord', options: { persistence?: Persistence; fetcher?: typeof fetch } = {}) {
  const source = resolve('apps/server/src/plugins/builtin', folder), manifest = JSON.parse(await readFile(join(source, 'ada-plugin.json'), 'utf8')) as PluginManifest;
  const bytes = new Map<string, Buffer>([['server.mjs', await bundle(folder)], ['desktop.js', Buffer.from('export default function FixtureView() {}')]]);
  bytes.set('guidance.md', await readFile(join('resources/prompts/integrations', folder === 'google-calendar' ? 'google.md' : 'discord.md')));
  for (const path of ['brand.svg', 'BRAND-LICENSE']) bytes.set(path, await readFile(join(source, path)));
  manifest.files = [...bytes].map(([path, value]) => ({ path, bytes: value.length, sha256: digest(value) }));
  const packages = new PluginPackages(directory), releaseDigest = digest('builtin-fixture-release');
  const installed = await packages.publish(manifest, bytes, { kind: 'bundled', release: releaseDigest }, new AbortController().signal);
  const selections = new PluginSelections(directory, releaseDigest);
  await selections.initializeIfAbsent([{ package: installed.reference, enabled: true, grants: manifest.grants, grantRevision: 1 }]);
  const credentials = new PluginCredentials(directory), brokers = new PluginBrokers(directory, selections, credentials, options.persistence ? pluginImportBroker(options.persistence, directory) : undefined, options.fetcher ?? fetch);
  const runtime = new PluginRuntime({ directory, packages, selections, brokers, reservedToolNames: reservedWorkToolNames(), peerFactory: record => {
    let module: PluginModule | undefined;
    const lifetime = new AbortController();
    return { processId: randomUUID(),
      async request(request: Omit<PluginWorkerRequest, 'protocol' | 'id'>, scope: PluginBrokerScope) {
        const context = { signal: AbortSignal.any([lifetime.signal, scope.signal]), ...request.context, broker: (method: Parameters<typeof brokers.call>[0], input: unknown) => brokers.call(method, input, scope) };
        if (request.method === 'activate') { module = (await nativeImport(pathToFileURL(join(record.path, 'server.mjs')).href + '?' + randomUUID())).default; await module.activate?.(context); return null; }
        if (request.method === 'deactivate') { await module?.deactivate?.(context); return null; }
        if (!request.handler || !module?.handlers[request.handler]) throw new Error('Missing test package handler.');
        return module.handlers[request.handler]!(request.input, context);
      },
      async close() { lifetime.abort(); return true; },
    };
  } });
  const tools = new LocalTools(directory).attachPlugins(runtime), taskId = randomUUID();
  const context = (authorize: () => Promise<boolean> = async () => true, signal = new AbortController().signal): PluginOperationContext => ({ taskId, attemptId: randomUUID(), authorize, signal });
  async function run(name: string, args: Record<string, unknown>, authorize = async () => true, signal = new AbortController().signal) {
    const call = context(authorize, signal);
    if (signal.aborted || !await authorize()) return { outcome: 'cancelled' as const, released: true, value: { error: 'Stopped before package dispatch.' } };
    const prepared = await tools.prepareOperation(taskId, name, args, call);
    return tools.executeOperation(taskId, call.attemptId, name, args, prepared.request, signal, authorize);
  }
  return { tools, runtime, packages, selections, installed, manifest, brokers, credentials, taskId, context, run,
    async prepare(name: string, args: Record<string, unknown>) { return (await tools.prepareOperation(taskId, name, args, context())).resources; },
    async action(id: string, args: Record<string, unknown> = {}) {
      const binding = (await runtime.catalog()).tools[0]!.binding;
      return runtime.action(binding, id, args, { commandId: randomUUID(), authorize: async () => true, signal: new AbortController().signal, owner: true });
    }, async close() { await tools.close(); } };
}
export async function emptyBuiltinHome() { const path = await mkdtemp(join(tmpdir(), 'Ada builtin package ')); return { path, close: () => rm(path, { recursive: true, force: true }) }; }
