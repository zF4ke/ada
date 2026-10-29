import { clearRecallCache } from './knowledge/recall.ts';
import { knowledgeLabel } from '../../../packages/protocol/src/knowledge.ts';
import { KnowledgeAssets } from './knowledge/assets.ts';
import { attachmentMediaType } from '../../../packages/protocol/src/attachment-files.ts';
import { maxAttachmentBytes, parseAttachments } from '../../../packages/protocol/src/attachments.ts';
import { createHash } from 'node:crypto';
import { createServer, request as forwardRequest, type ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Persistence } from './persistence.ts';
import { CommandError, parseInput, type Connection } from '../../../packages/protocol/src/index.ts';
import { ModelError } from './models/json.ts';
import type { TaskCommand } from '../../../packages/protocol/src/work.ts';
import { Checkpoints } from './checkpoints.ts';
import { finishKnowledgeErasure } from './knowledge/erasure.ts';
import { startRuntime } from './runtime.ts';
import { restoreMemory } from './checkpoint-recovery.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolkitPrograms } from './toolkit/programs.ts';
import type { ToolkitAction } from '../../../packages/protocol/src/toolkit.ts';
import { RuntimeReleases, sameRelease, type ReleaseReference } from './self-change/releases.ts';
import { EngineState } from './self-change/engine-state.ts';
import { SharedScreen } from './work/shared-screen.ts';
import type { ScreenShare, SharedFrame } from '../../../packages/protocol/src/screen-sharing.ts';
import { deliveredArtifact } from './work/artifacts.ts';
import { buildIdentity } from './build-identity.ts';
import { Devices } from './devices/service.ts';
import { pipeline } from 'node:stream/promises';
import type { DevicesCommand } from '../../../packages/protocol/src/devices.ts';
import type { DevicesOptions } from './devices/service.ts';
import { WebSearch } from './work/web-search.ts';
import { pluginRoute, legacyPluginRoute } from './plugins/routes.ts';
import type { PluginCompositionStartup } from './self-change/plugin-handoff.ts';
import type { PluginServicesOptions } from './plugin-services.ts';
import { pluginLimits } from '../../../packages/plugins/src/manifest.ts';
import { assertInstallAvailable } from '../../desktop/src/setup/install-recovery.ts';
import { presentTask } from './work/presentation.ts';
import { LocalThreadIngestion } from './thread-history/ingestion.ts';
import { threadHistoryRoute } from './thread-history/routes.ts';
import { MediaConfiguration } from './media/configuration.ts';
import { mediaSettingsRoute } from './media/routes.ts';

async function readJson(request: import('node:http').IncomingMessage, limit = 400_000) {
  if (request.headers['content-type'] !== 'application/json') throw new ModelError('invalid_request', 'Expected JSON.');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new ModelError('invalid_request', 'Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export async function startServer(dataDirectory: string, options: { suspended?: boolean; probe?: boolean; devices?: boolean | DevicesOptions; onShutdown?: () => unknown; pluginHandoff?: PluginCompositionStartup; pluginOptions?: Pick<PluginServicesOptions, 'runtimeRoot' | 'fetcher' | 'peerFactory'> } = {}) {
  await mkdir(dataDirectory, { recursive: true });
  if (!options.probe) await assertInstallAvailable(dataDirectory);
  const persistence = new Persistence(join(dataDirectory, 'ada.sqlite'));
  const runtime = await persistence.ready.catch(async error => { await persistence.close(); throw error; });
  await finishKnowledgeErasure(persistence, dataDirectory).catch(async error => { await persistence.close(); throw error; });
  const checkpoints = new Checkpoints(dataDirectory, persistence);
  const webSearch = new WebSearch(dataDirectory);
  const mediaConfiguration = new MediaConfiguration(dataDirectory);
  const token = randomBytes(32).toString('hex');
  const instanceId = randomUUID();
  const changes = new EventEmitter();
  changes.setMaxListeners(0);
  const sharedScreen = new SharedScreen();
  const pluginOptions = { ...options.pluginOptions, instanceId, pluginHandoff: options.pluginHandoff };
  let services = await startRuntime(persistence, dataDirectory, checkpoints, () => changes.emit('commit'), options.suspended, sharedScreen, options.probe, pluginOptions).catch(async error => { await persistence.close(); throw error; });
  changes.on('commit', () => services.indexing.kick());
  const threadHistory = new LocalThreadIngestion(persistence, undefined, () => changes.emit('commit'));
  let maintenance: Promise<unknown> | undefined, closing = false, runtimeFailed = false, activeWrites = 0;
  let switchingRuntime = false;
  let pluginPreparation: Promise<void> | undefined, preparedServices: typeof services | undefined, resuming: Promise<void> | undefined;
  const preparePlugins = () => {
    if (preparedServices === services) return Promise.resolve();
    if (pluginPreparation) return pluginPreparation;
    if (closing) return Promise.reject(new Error('The server is closing.'));
    const current = services;
    const operation = current.plugins.preparePluginResume().then(() => { preparedServices = current; }).finally(() => { if (pluginPreparation === operation) pluginPreparation = undefined; });
    pluginPreparation = operation;
    // The host owns this promise even when an older caller does not await it.
    void operation.catch(() => undefined); return operation;
  };
  const settleResume = async () => { await resuming?.catch(() => undefined); await pluginPreparation?.catch(() => undefined); };
  let devices: Devices | undefined, devicesReady: Promise<void> | undefined;
  if (options.suspended) maintenance = Promise.resolve();
  const erase = async (id: string, roots: string[], fingerprint: string, keepTransfer?: string) => {
    const receipt = await persistence.deletionReceipt(id);
    if (receipt && JSON.stringify(receipt.plan.roots) !== JSON.stringify([...new Set(roots)].sort())) throw new CommandError('conflict', 'That deletion identity has different sources.');
    const reviewed = receipt?.plan ?? await persistence.deletionPlan(roots);
    if (!receipt && reviewed.fingerprint !== fingerprint) throw new CommandError('conflict', 'Deletion scope changed. Review it again.');
    await devices?.interruptTransfers(keepTransfer);
    while (activeWrites) await delay(10);
    await settleResume(); preparedServices = undefined; resuming = undefined;
    await services.close().catch(error => { runtimeFailed = true; throw error; });
    try {
      await checkpoints.whenIdle();
      if (!receipt) {
        const current = await persistence.deletionPlan(roots);
        const scope = ({ fingerprint: _fingerprint, ...value }: typeof current) => value;
        if (JSON.stringify(scope(current)) !== JSON.stringify(scope(reviewed))) throw new CommandError('conflict', 'Deletion scope changed while stopping work. Review it again.');
        await persistence.eraseKnowledge(id, roots, current.fingerprint);
        clearRecallCache(persistence);
      }
      await finishKnowledgeErasure(persistence, dataDirectory);
      const retained = await persistence.deletionReceipt(id);
      const affectedCheckpoints = (await checkpoints.list()).filter(point => point.deletedRecords || point.error).map(point => point.id);
      changes.emit('commit');
      return { id, complete: retained?.state === 'complete', error: retained?.error ?? undefined, affectedCheckpoints };
    } finally {
      if (!closing) {
        try { services = await startRuntime(persistence, dataDirectory, checkpoints, () => changes.emit('commit'), false, sharedScreen, options.probe, pluginOptions); }
        catch (error) { runtimeFailed = true; throw error; }
      }
    }
  };
  const streams = new Set<ServerResponse>();
  const restore = async (id: string, checkpointId: string) => {
    while (activeWrites) await delay(10);
    await settleResume(); preparedServices = undefined; resuming = undefined;
    await services.close().catch(error => { runtimeFailed = true; throw error; });
    try {
      await checkpoints.whenIdle();
      const result = await restoreMemory(checkpoints, persistence, dataDirectory, id, checkpointId);
      changes.emit('commit'); return result;
    } finally {
      if (!closing) {
        try { services = await startRuntime(persistence, dataDirectory, checkpoints, () => changes.emit('commit'), false, sharedScreen, options.probe, pluginOptions); }
        catch (error) { runtimeFailed = true; throw error; }
      }
    }
  };
  const answer = (response: ServerResponse, status: number, data: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(data));
  };
  const server = createServer(async (request, response) => {
    // Renderer content has no HTTP credential. Only the desktop main process connects.
    const provided = Buffer.from(request.headers.authorization?.replace(/^Bearer /, '') ?? '');
    const expected = Buffer.from(token);
    if (request.headers.origin || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      answer(response, 401, { error: 'unauthorized' }); return;
    }
    let url: URL;
    try { url = new URL(request.url ?? '/', 'http://127.0.0.1'); }
    catch { answer(response, 400, { error: 'Invalid request URL.' }); return; }
    const duringMaintenance = ['/v1/input', '/v1/tasks/command', '/v1/events/ack', '/v1/screen/stop', '/v1/screen/frame', '/v1/screen/fail', '/v1/shutdown'].includes(url.pathname);
    const mutating = request.method === 'POST' || request.method === 'PUT';
    const trackedWrite = mutating && !duringMaintenance && !['/v1/knowledge/deletion/erase', '/v1/checkpoints/restore'].includes(url.pathname);
    if (trackedWrite) activeWrites++;
    const read = async () => {
      const body = await readJson(request);
      if ((maintenance || runtimeFailed) && !duringMaintenance) throw new ModelError('maintenance', 'Ada is finishing local maintenance. Try again shortly.');
      return body;
    };
    try {
      if (closing || (maintenance || runtimeFailed) && mutating && !duringMaintenance) throw new ModelError('maintenance', 'Ada is finishing local maintenance. Try again shortly.');
      const mediaResult = await mediaSettingsRoute(mediaConfiguration, request.method, url, read);
      if (mediaResult) { answer(response, mediaResult.status, mediaResult.body); return; }
      const historyResult = await threadHistoryRoute(threadHistory, request.method, url, read);
      if (historyResult) { answer(response, historyResult.status, historyResult.body); return; }
      if (url.pathname === '/v1/plugins' || url.pathname.startsWith('/v1/plugins/')) {
        if (mutating && request.headers['x-ada-plugin-host'] !== instanceId) throw new ModelError('stale_plugin_host', 'The connected Ada server changed. Refresh the plugin library before changing it.');
        const controller = new AbortController(); response.once('close', () => controller.abort());
        const result = await pluginRoute(services.plugins, request.method, url.pathname,
          () => readJson(request, url.pathname === '/v1/plugins/command' ? Math.ceil(pluginLimits.archiveBytes * 4 / 3) + 2_000_000 : 64000),
          { commandId: randomUUID(), owner: true, signal: controller.signal, authorize: async () => !closing && !maintenance && !runtimeFailed });
        if (result) { answer(response, result.status, result.body); return; }
      }
      if (request.method === 'GET' && url.pathname === '/v1/health') {
        const components = services.health();
        answer(response, 200, { version: 1, instanceId, runtime, maintenance: Boolean(maintenance), runtimeFailed: runtimeFailed || components.failed,
          componentFailures: components.componentFailures, features: ['models', 'tasks', 'interpretation'] });
      } else if (request.method === 'POST' && url.pathname === '/v1/shutdown') {
        // Owner-confirmed local shutdown for version updates. Authenticated like every
        // other route; explicit confirmation only, no parameters. Works during maintenance
        // so a stuck server can always be stopped. The process exits when its handles drain.
        const body = await read() as { confirm?: unknown };
        if (!body || typeof body !== 'object' || (body as { confirm?: unknown }).confirm !== true || Object.keys(body).some(key => key !== 'confirm')) throw new ModelError('invalid_request', 'Confirm the server shutdown.');
        closing = true;
        answer(response, 200, { stopping: true });
        setImmediate(() => {
          const done = options.onShutdown ? options.onShutdown() : api.close();
          Promise.resolve(done).catch(error => console.error(error instanceof Error ? error.message : 'Server shutdown failed.'));
        });
      } else if (request.method === 'POST' && url.pathname === '/v1/attachments') {
        if (maintenance || runtimeFailed) throw new ModelError('maintenance', 'Ada is finishing maintenance.');
        const value = await readJson(request, Math.ceil(maxAttachmentBytes * 4 / 3) + 20_000) as { attachment: unknown; data: string };
        const [item] = parseAttachments([value.attachment]);
        if (typeof value.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.data)) throw new CommandError('invalid_input', 'Invalid attachment bytes.');
        const bytes = Buffer.from(value.data, 'base64');
        if (bytes.length !== item!.bytes || bytes.length > maxAttachmentBytes || createHash('sha256').update(bytes).digest('hex') !== item!.hash || attachmentMediaType(bytes, item!.name) !== item!.mediaType) throw new CommandError('invalid_input', 'The attachment failed verification.');
        const asset = await new KnowledgeAssets(dataDirectory, persistence).stage(bytes);
        answer(response, 200, { ...item, ...asset, path: join(dataDirectory, 'assets', asset.hash.slice(0, 2), asset.hash) });
      } else if (request.method === 'GET' && url.pathname === '/v1/screen') {
        answer(response, 200, sharedScreen.state());
      } else if (request.method === 'GET' && url.pathname === '/v1/screen/next') {
        const controller = new AbortController();
        response.once('close', () => controller.abort());
        answer(response, 200, await sharedScreen.next(url.searchParams.get('id') ?? '', controller.signal));
      } else if (request.method === 'POST' && url.pathname === '/v1/screen/start') {
        answer(response, 200, sharedScreen.start(await read() as ScreenShare));
      } else if (request.method === 'POST' && url.pathname === '/v1/screen/frame') {
        sharedScreen.deliver(await readJson(request, 12_010_000) as SharedFrame); answer(response, 200, { accepted: true });
      } else if (request.method === 'POST' && ['/v1/screen/stop', '/v1/screen/fail'].includes(url.pathname)) {
        const body = await read() as { id: string; requestId?: string };
        if (!body || typeof body.id !== 'string') throw new ModelError('invalid_request', 'Invalid screen session.');
        if (url.pathname.endsWith('/stop')) sharedScreen.stop(body.id);
        else if (typeof body.requestId === 'string') sharedScreen.fail(body.id, body.requestId);
        else throw new ModelError('invalid_request', 'Invalid frame request.');
        answer(response, 200, { stopped: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/runtime') {
        const releases = new RuntimeReleases(dataDirectory);
          answer(response, 200, { selection: await releases.selection(), versions: await releases.restoreVersions(), build: { version: buildIdentity.version, commit: buildIdentity.commit }, desktop: await releases.desktopStatus(), changes: (await releases.switches()).map(({ request, result }) => ({ id: request.id, mode: request.mode, createdAt: request.createdAt, status: result?.status ?? 'pending', error: result?.error })), engines: await new EngineState(dataDirectory).status() });
      } else if (request.method === 'POST' && url.pathname === '/v1/runtime/restore') {
        const body = await read() as { id?: string; expected?: ReleaseReference | null; target?: ReleaseReference | null; scope?: 'engine' };
        if (!body || typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id) || !('expected' in body) || Object.keys(body).some(key => !['id', 'expected', 'scope', 'target'].includes(key)) || body.scope !== undefined && body.scope !== 'engine') throw new ModelError('invalid_request', 'Invalid runtime restoration.');
        if (body.target !== undefined && body.target !== null && (typeof body.target !== 'object' || !/^[a-f0-9-]{36}$/.test(body.target.id) || !/^[a-f0-9]{64}$/.test(body.target.hash) || Object.keys(body.target).some(key => !['id', 'hash'].includes(key)))) throw new ModelError('invalid_request', 'Invalid restoration target.');
        if (body.scope === 'engine') {
          const engines = new EngineState(dataDirectory), prior = (await engines.requests()).find(value => value.id === body.id);
          if (prior) {
            if (prior.taskId !== null || prior.mode !== 'restore' || !sameRelease(prior.expected, body.expected!) || body.target !== undefined && !sameRelease(prior.target, body.target)) throw new CommandError('conflict', 'That restoration identity has different content.');
            answer(response, 200, { id: body.id, requested: true }); return;
          }
          const selection = await engines.selection();
          if (!selection || !sameRelease(selection.current, body.expected!)) throw new CommandError('conflict', 'The app version changed. Refresh before restoring.');
          answer(response, 200, await engines.request({ id: body.id, taskId: null, expected: selection.current, target: body.target === undefined ? selection.previous : body.target, mode: 'restore', reason: 'Owner requested app restoration from Recovery.', createdAt: new Date().toISOString() })); return;
        }
        const releases = new RuntimeReleases(dataDirectory), prior = (await releases.switches()).find(entry => entry.request.id === body.id);
        if (prior) {
          if (prior.request.taskId !== null || prior.request.mode !== 'restore' || !sameRelease(prior.request.expected, body.expected!) || body.target !== undefined && !sameRelease(prior.request.target, body.target)) throw new CommandError('conflict', 'That restoration identity has different content.');
          answer(response, 200, { requested: true, id: body.id });
        } else {
          const selection = await releases.selection();
          if (!selection || !sameRelease(selection.current, body.expected!)) throw new CommandError('conflict', 'The active runtime changed. Refresh before restoring.');
          answer(response, 200, await releases.request({ id: body.id, taskId: null, expected: selection.current, target: body.target === undefined ? selection.previous : body.target, mode: 'restore', reason: 'Owner requested restoration from Recovery.', createdAt: new Date().toISOString() }));
        }
      } else if (request.method === 'GET' && url.pathname === '/v1/toolkit') {
        answer(response, 200, await new ToolkitPrograms(dataDirectory).catalog(persistence));
      } else if (request.method === 'POST' && url.pathname === '/v1/tasks/browser') {
        const body = await read() as { taskId?: string };
        if (!body || typeof body.taskId !== 'string') throw new ModelError('invalid_request', 'Invalid task.');
        await services.work.showBrowser(body.taskId); answer(response, 200, { shown: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/toolkit/view') {
        answer(response, 200, await new ToolkitPrograms(dataDirectory).view(persistence, url.searchParams.get('application') ?? '', url.searchParams.get('release') ?? ''));
      } else if (request.method === 'POST' && url.pathname === '/v1/toolkit/action') {
        const body = await read() as { commandId?: string; action?: ToolkitAction };
        if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['commandId', 'action'].includes(key)) || !body.action || typeof body.commandId !== 'string') throw new ModelError('invalid_request', 'Invalid application action.');
        answer(response, 200, (await services.work.command({ kind: 'start', commandId: body.commandId, taskId: body.commandId, goal: `Run ${body.action.action} in ${body.action.application}.`, model: 'local/toolkit', directToolkit: body.action })).map(presentTask));
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/deletion/plan') {
        const body = await read() as { roots?: string[] };
        if (!body || typeof body !== 'object' || Object.keys(body).some(key => key !== 'roots')) throw new ModelError('invalid_request', 'Invalid deletion preview.');
        const plan = await persistence.deletionPlan(body.roots!);
        answer(response, 200, { roots: plan.roots, fingerprint: plan.fingerprint, records: plan.records.length, tasks: plan.taskIds.length, replies: plan.affectedReplyInputIds.length, assets: plan.assetHashes.length, applications: plan.toolkitApplications.length, schedules: plan.scheduleIds?.length ?? 0 });
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/deletion/erase') {
        const body = await read() as { id?: string; roots?: string[]; fingerprint?: string };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.id) || !Array.isArray(body.roots) || typeof body.fingerprint !== 'string' || Object.keys(body).some(key => !['id', 'roots', 'fingerprint'].includes(key))) throw new ModelError('invalid_request', 'Invalid deletion request.');
        if (maintenance || runtimeFailed) throw new ModelError('maintenance', 'Maintenance is already running.');
        maintenance = erase(body.id, body.roots, body.fingerprint);
        try { answer(response, 200, await maintenance); } finally { maintenance = undefined; }
      } else if (url.pathname === '/v1/devices' && ['GET', 'POST'].includes(request.method ?? '')) {
        if (!devices) { answer(response, 503, { error: 'Device connections are unavailable in this runtime.' }); return; }
        await devicesReady;
        try {
          if (request.method === 'GET') answer(response, 200, await devices.state());
          else { const result = await devices.command(await read() as DevicesCommand); changes.emit('commit'); answer(response, 200, result); }
        } catch (error) { answer(response, 400, { error: error instanceof Error ? error.message : 'Could not update device configuration.' }); }
      } else if (request.method === 'POST' && ['/v1/checkpoints/models-preview', '/v1/checkpoints/models-restore'].includes(url.pathname)) {
        const body = await read() as { checkpointId?: string; expected?: string };
        const restoring = url.pathname.endsWith('models-restore');
        if (!body || typeof body.checkpointId !== 'string' || restoring && (typeof body.expected !== 'string' || !/^[a-f0-9]{64}$/.test(body.expected)) ||
          Object.keys(body).some(key => !['checkpointId', ...(restoring ? ['expected'] : [])].includes(key))) throw new ModelError('invalid_request', 'Invalid settings restore request.');
        const saved = await checkpoints.modelConfiguration(body.checkpointId, path => persistence.restorePreview(path));
        if (!restoring) answer(response, 200, services.models.previewConfigurationRestore(saved));
        else {
          const target = (await checkpoints.list()).find(point => point.id === body.checkpointId)!;
          if (!target.pinned) await checkpoints.pin(target.id, true);
          try {
            await checkpoints.create();
            answer(response, 200, await services.models.restoreConfiguration(saved, body.expected!));
          } finally { if (!target.pinned) await checkpoints.pin(target.id, false); }
        }
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints/restore-preview') {
        const body = await read() as { checkpointId?: string };
        if (!body || typeof body.checkpointId !== 'string' || Object.keys(body).some(key => key !== 'checkpointId')) throw new ModelError('invalid_request', 'Invalid restore preview.');
        const preview = await checkpoints.withVerified(body.checkpointId, path => persistence.restorePreview(join(path, 'ada.sqlite')));
        const { assets: _assets, ...counts } = preview; answer(response, 200, counts);
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints/restore') {
        const body = await read() as { id?: string; checkpointId?: string };
        const valid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
        if (!body || !valid(body.id) || !valid(body.checkpointId) || Object.keys(body).some(key => !['id', 'checkpointId'].includes(key))) throw new ModelError('invalid_request', 'Invalid restore request.');
        maintenance = restore(body.id!, body.checkpointId!);
        try { answer(response, 200, await maintenance); } finally { maintenance = undefined; }
      } else if (request.method === 'GET' && url.pathname === '/v1/checkpoints') {
        answer(response, 200, await checkpoints.list());
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints') {
        const body = await read() as { id?: unknown };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.id) || Object.keys(body).some(key => key !== 'id')) throw new ModelError('invalid_request', 'Invalid checkpoint request.');
        answer(response, 200, await checkpoints.create(undefined, body.id));
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints/pin') {
        const body = await read() as { id?: unknown; pinned?: unknown };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || typeof body.pinned !== 'boolean' || Object.keys(body).some(key => !['id', 'pinned'].includes(key))) throw new ModelError('invalid_request', 'Invalid checkpoint pin request.');
        await checkpoints.pin(body.id, body.pinned); answer(response, 200, {});
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints/remove') {
        const body = await read() as { id?: unknown };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || Object.keys(body).some(key => key !== 'id')) throw new ModelError('invalid_request', 'Invalid checkpoint removal request.');
        await checkpoints.remove(body.id); answer(response, 200, {});
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks') {
        answer(response, 200, await persistence.desktopTasks());
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks/context') {
        answer(response, 200, await persistence.context('current', url.searchParams.get('id') ?? '') ?? null);
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks/progress') {
        answer(response, 200, await persistence.work('progress', url.searchParams.get('id') ?? ''));
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks/thread') {
        answer(response, 200, await persistence.work('thread', url.searchParams.get('id') ?? '', url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined, url.searchParams.has('watch') ? url.searchParams.get('watch')!.split(',') : undefined));
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks/thread-evidence') {
        const query = Object.fromEntries(['after', 'field', 'offset', 'call'].filter(key => url.searchParams.has(key)).map(key => [key, Number(url.searchParams.get(key))]));
        answer(response, 200, await persistence.work('threadEvidence', url.searchParams.get('id') ?? '', url.searchParams.get('attempt') ?? '', query));
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks/artifact') {
        answer(response, 200, await deliveredArtifact(persistence, dataDirectory, url.searchParams.get('id') ?? '', url.searchParams.get('path') ?? ''));
      } else if (request.method === 'POST' && url.pathname === '/v1/tasks/command') {
        const command = await read() as TaskCommand;
        if (maintenance || runtimeFailed) {
          if (!['stop', 'pause'].includes(command?.kind)) throw new ModelError('maintenance', 'Task starts and resumes wait for maintenance to finish.');
          const changed = await persistence.work('apply', command); changes.emit('commit'); answer(response, 200, changed.map(presentTask)); return;
        }
        if ((command?.kind === 'start' || command?.kind === 'resume' && command.model !== undefined) && !services.models.state().configuration.routes.some(route => route.model === command.model)) throw new ModelError('model_unavailable', 'Enable this model before starting or resuming a task.');
        answer(response, 200, (await services.work.command(command)).map(presentTask));
      } else if (request.method === 'GET' && url.pathname === '/v1/schedules') {
        answer(response, 200, await persistence.schedules('page', url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined, url.searchParams.get('includeFinished') === 'true'));
      } else if (request.method === 'GET' && url.pathname === '/v1/schedules/reminders') {
        if (url.searchParams.get('order') === 'recent') answer(response, 200, await persistence.schedules('recentReminderPage', url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined));
        else answer(response, 200, await persistence.schedules('reminderPage', url.searchParams.has('after') ? Number(url.searchParams.get('after')) : undefined));
      } else if (request.method === 'GET' && url.pathname === '/v1/schedules/deliveries') {
        if (url.searchParams.has('ids')) answer(response, 200, await persistence.schedules('currentReminders', JSON.parse(url.searchParams.get('ids')!)));
        else answer(response, 200, await persistence.schedules('deliveries', url.searchParams.has('after') ? Number(url.searchParams.get('after')) : undefined));
      } else if (request.method === 'POST' && url.pathname === '/v1/schedules') {
        const value = await read() as { commandId?: unknown; command?: unknown; acknowledge?: unknown };
        if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['commandId', 'command', 'acknowledge'].includes(key))) throw new ModelError('invalid_request', 'Invalid schedule action.');
        if (typeof value.acknowledge === 'string' && value.commandId === undefined && value.command === undefined) {
          answer(response, 200, await persistence.schedules('acknowledge', value.acknowledge));
        } else if (typeof value.commandId === 'string' && value.command && value.acknowledge === undefined) {
          answer(response, 200, await persistence.schedules('control', value.commandId, value.command as import('../../../packages/protocol/src/schedules.ts').ScheduleControl));
        } else throw new ModelError('invalid_request', 'Choose a schedule control or a reminder acknowledgment.');
        changes.emit('commit');
      } else if (request.method === 'GET' && url.pathname === '/v1/models/costs') {
        const dayStart = url.searchParams.get('dayStart') ?? '';
        const timestamp = Date.parse(dayStart);
        if (!Number.isFinite(timestamp) || timestamp > Date.now() || timestamp < Date.now() - 48 * 60 * 60 * 1000) throw new ModelError('invalid_request', 'Invalid day boundary.');
        answer(response, 200, await persistence.costs(dayStart));
      } else if (request.method === 'GET' && url.pathname === '/v1/models/accounting') {
        const id = url.searchParams.get('id') ?? '', before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined;
        if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) throw new ModelError('invalid_request', 'Invalid accounting history cursor.');
        answer(response, 200, await persistence.accounting({ method: 'history', id, before }));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/reviews') {
        const page = await persistence.reviews('state', url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined);
        answer(response, 200, { ...page, jobs: page.jobs.map(job => ({ ...job, ...(job.task ? { task: presentTask(job.task) } : {}) })) });
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/reviews') {
        const value = await read() as import('../../../packages/protocol/src/memory-reviews.ts').MemoryReviewConfiguration;
        const page = await persistence.reviews('configure', value);
        answer(response, 200, { ...page, jobs: page.jobs.map(job => ({ ...job, ...(job.task ? { task: presentTask(job.task) } : {}) })) });
        await services.work.refresh(); changes.emit('commit');
      } else if (request.method === 'GET' && url.pathname === '/v1/models/intelligence') {
        answer(response, 200, services.models.intelligence.state());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/intelligence') {
        try { answer(response, 200, await services.models.intelligence.connect(await read())); }
        catch (error) { if (error instanceof ModelError) throw error; throw new ModelError('invalid_key', error instanceof Error ? error.message : 'Enter a valid API key.'); }
      } else if (request.method === 'GET' && url.pathname === '/v1/models/search') {
        answer(response, 200, await webSearch.state());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/search') {
        answer(response, 200, await webSearch.connect(await read()));
      } else if (request.method === 'GET' && url.pathname === '/v1/models') {
        answer(response, 200, services.models.state());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/refresh') {
        answer(response, 200, await services.models.refresh());
        services.interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/embedding/refresh') {
        answer(response, 200, await services.models.refreshEmbeddingMetadata());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/configuration') {
        const expected = request.headers['x-ada-model-configuration-revision'];
        if (expected !== undefined && typeof expected !== 'string') throw new ModelError('invalid_configuration', 'Invalid model settings revision.');
        answer(response, 200, await services.models.configure(await read(), expected));
      } else if (request.method === 'POST' && url.pathname === '/v1/models/local/discover') {
        answer(response, 200, await services.models.discoverLocal(await read()));
        services.interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/key') {
        answer(response, 200, await services.models.connect(await read()));
        services.interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/zen/key') {
        answer(response, 200, await services.models.connectZen(await read()));
        services.interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/zen/review-charge') {
        answer(response, 200, await services.models.reviewZenCharge()); services.interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/invoke') {
        answer(response, 200, await services.models.invoke(await read()));
      } else if (request.method === 'GET' && url.pathname === '/v1/models/attempt') {
        answer(response, 200, await services.models.attempt(url.searchParams.get('id') ?? '') ?? null);
      } else if (request.method === 'POST' && url.pathname === '/v1/models/cancel') {
        const id = await read();
        if (typeof id !== 'string') throw new ModelError('invalid_request', 'Invalid attempt.');
        services.models.cancel(id); answer(response, 200, { requested: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/conversation') {
        answer(response, 200, await persistence.snapshot({ limit: 100 }));
      } else if (request.method === 'GET' && url.pathname === '/v1/conversation/context') {
        answer(response, 200, await services.interpreter.context());
      } else if (request.method === 'GET' && url.pathname === '/v1/conversation/progress') {
        answer(response, 200, await services.interpreter.progress());
      } else if (request.method === 'POST' && url.pathname === '/v1/conversation/page') {
        answer(response, 200, await persistence.snapshot(await readJson(request, 4_000_000) as import('../../../packages/protocol/src/index.ts').ConversationPageRequest));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/recall') {
        const id = url.searchParams.get('id');
        if (id) {
          const receipt = await persistence.recall('inspect', id);
          answer(response, receipt ? 200 : 404, receipt ?? { error: 'recall_unavailable' });
        } else answer(response, 200, await persistence.recall('list', {
          ...(url.searchParams.has('commandId') ? { commandId: url.searchParams.get('commandId')! } : {}),
          ...(url.searchParams.has('taskId') ? { taskId: url.searchParams.get('taskId')! } : {}),
          ...(url.searchParams.has('before') ? { before: Number(url.searchParams.get('before')) } : {}),
          ...(url.searchParams.has('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
        }));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/input') {
        const result = await persistence.knowledge('input', url.searchParams.get('id') ?? '');
        answer(response, result ? 200 : 404, result ?? { error: 'source_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/index') {
        answer(response, 200, await services.indexing.status());
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/index/retry') {
        await services.indexing.retry(); answer(response, 200, { requested: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/record') {
        const result = await persistence.knowledge('inspect', url.searchParams.get('id') ?? '', url.searchParams.get('revision') ?? undefined);
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/neighborhood') {
        const result = await persistence.knowledge('neighborhood', url.searchParams.get('id') ?? '', url.searchParams.get('revision') ?? undefined, Number(url.searchParams.get('after') ?? 0));
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/search-connected') {
        await persistence.search('synchronize');
        answer(response, 200, await persistence.knowledge('graphSearch', url.searchParams.get('query') ?? '', Number(url.searchParams.get('after') ?? 0), url.searchParams.get('kind') ?? ''));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/ability') {
        const result = await persistence.knowledge('ability', url.searchParams.get('id') ?? '', Number(url.searchParams.get('after') ?? 0));
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/history') {
        answer(response, 200, await persistence.knowledge('history', url.searchParams.get('id') ?? ''));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/history-page') {
        answer(response, 200, await persistence.knowledge('historyPage', url.searchParams.get('id') ?? '', Number(url.searchParams.get('before') ?? 0)));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/processing') {
        const result = await persistence.knowledge('recordProcessing', url.searchParams.get('id') ?? '', services.models.state().configuration.embedding?.generation);
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/imports') {
        answer(response, 200, await persistence.importing('list', Number(url.searchParams.get('after') ?? 0)));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge') {
        const page = await persistence.knowledge('browse', Number(url.searchParams.get('after') ?? 0), 40, url.searchParams.get('query') ?? '', url.searchParams.get('kind') ?? '');
        answer(response, 200, url.searchParams.get('summary') !== 'true' ? page : { ...page, records: page.records.map(record => ({ recordId: record.recordId, revisionId: record.revisionId, kind: record.kind, status: record.status, needsReview: record.needsReview, label: knowledgeLabel(record.content) })) });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/insights') {
        answer(response, 200, await persistence.insights('page', url.searchParams.get('clientId') ?? '',
          (url.searchParams.get('receipt') ?? 'dismissed') as 'notified' | 'dismissed', Number(url.searchParams.get('after') ?? 0)));
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/insights/ack') {
        const value = await read() as { clientId: string; id: string; kind: 'notified' | 'dismissed' };
        answer(response, 200, await persistence.insights('acknowledge', value.clientId, value.id, value.kind));
      } else if (request.method === 'POST' && url.pathname === '/v1/input/retry') {
        const commandId = await read();
        if (typeof commandId !== 'string') throw new CommandError('invalid_input', 'Invalid input identity.');
        await services.interpreter.retry(commandId); answer(response, 200, { requested: true });
      } else if (request.method === 'POST' && url.pathname === '/v1/input/stop') {
        const commandId = await read();
        if (typeof commandId !== 'string') throw new CommandError('invalid_input', 'Invalid input identity.');
        await services.interpreter.stop(commandId); answer(response, 200, { requested: true });
      } else if (request.method === 'POST' && url.pathname === '/v1/input') {
        if (request.headers['content-type'] !== 'application/json') { answer(response, 415, { error: 'content_type' }); return; }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 400_000) { answer(response, 413, { error: 'input_too_large' }); return; }
          chunks.push(chunk);
        }
        const command = parseInput(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        for (const attachment of command.attachments ?? []) {
          const expected = join(dataDirectory, 'assets', attachment.hash.slice(0, 2), attachment.hash);
          if (attachment.path !== expected) throw new CommandError('invalid_input', 'The attachment is outside managed storage.');
          const assets = new KnowledgeAssets(dataDirectory, persistence);
          const bytes = await assets.read(attachment.hash, attachment.bytes);
          if (attachment.mediaType !== attachmentMediaType(bytes, attachment.name)) throw new CommandError('invalid_input', 'The attachment format does not match its bytes.');
          await assets.stage(bytes);
        }
        const receipt = await persistence.accept(command);
        changes.emit('commit');
        services.interpreter.kick();
        answer(response, 200, receipt);
      } else if (request.method === 'POST' && url.pathname === '/v1/events/ack') {
        const sequence = await read();
        if (typeof sequence !== 'number') throw new CommandError('invalid_input', 'Invalid event cursor.');
        await persistence.acknowledgeEvents(sequence); answer(response, 200, { acknowledged: sequence });
      } else if (request.method === 'GET' && url.pathname === '/v1/events') {
        let cursor = Number(url.searchParams.get('after') ?? 0);
        if (!Number.isSafeInteger(cursor) || cursor < 0) { answer(response, 400, { error: 'invalid_cursor' }); return; }
        if (cursor > await persistence.eventSequence()) { answer(response, 409, { error: 'snapshot_required' }); return; }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' });
        response.flushHeaders();
        streams.add(response);
        let pumping = false, dirty = false, closed = false;
        const waitForDrain = () => new Promise<boolean>(resolve => {
          if (closed || response.destroyed) { resolve(false); return; }
          const finish = (drained: boolean) => { clearTimeout(timer); response.off('drain', onDrain); response.off('close', onClose); resolve(drained); };
          const onDrain = () => finish(true), onClose = () => finish(false);
          const timer = setTimeout(() => finish(false), 30_000);
          response.once('drain', onDrain); response.once('close', onClose);
        });
        const pump = async () => {
          dirty = true;
          if (pumping || closed) return;
          pumping = true;
          try {
            while (dirty && !closed) {
              dirty = false;
              const events = await persistence.events(cursor);
              for (const event of events) {
                if (closed) break;
                if (!response.write(`id: ${event.sequence}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`)) {
                  // A full buffer is normal during a burst. Reconnect only if it stays full.
                  if (!await waitForDrain()) { response.destroy(); break; }
                }
                cursor = event.sequence;
              }
              if (events.length === 100) dirty = true;
            }
          } catch { response.destroy(); }
          finally { pumping = false; }
        };
        const heartbeat = setInterval(() => { if (!closed && !response.writableNeedDrain) response.write(': alive\n\n'); }, 15_000);
        changes.on('commit', pump);
        response.on('close', () => { closed = true; clearInterval(heartbeat); changes.off('commit', pump); streams.delete(response); });
        void pump();
      } else {
        const controller = new AbortController(); response.once('close', () => controller.abort());
        const legacy = await legacyPluginRoute(services.plugins, request.method, url.pathname, read,
          { commandId: randomUUID(), owner: true, signal: controller.signal, authorize: async () => !closing && !maintenance && !runtimeFailed });
        if (legacy) answer(response, legacy.status, legacy.body); else answer(response, 404, { error: 'not_found' });
      }
    } catch (error) {
      if (error instanceof ModelError) { answer(response, error.code === 'configuration_changed' ? 409 : 400, { error: error.code, message: error.message }); return; }
      const code = error instanceof CommandError ? error.code : error instanceof Error ? error.message : '';
      const status = code === 'conflict' || code === 'resource_conflict' ? 409 : error instanceof SyntaxError || code === 'invalid_input' ? 400 : 503;
      answer(response, status, { error: status === 503 ? 'storage_unavailable' : code || 'invalid_json' });
    } finally { if (trackedWrite) activeWrites--; }
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No local server address.');
    const connection: Connection = { version: 1, port: address.port, token, instanceId, pid: process.pid };
    if (!options.probe && (options.devices ?? process.env.ADA_ENABLE_DEVICES === '1')) {
      const merge = async (path: string, signal?: AbortSignal, secret?: string) => {
        signal?.throwIfAborted();
        if (maintenance || closing || runtimeFailed) throw new Error('The server is busy. Ada will retry the knowledge transfer.');
        const plan = await persistence.transfer('inspectSnapshot', path, secret);
        for (let index = 0; index < plan.localErasureRoots.length; index += 100) {
          signal?.throwIfAborted();
          const roots = plan.localErasureRoots.slice(index, index + 100), deletion = await persistence.deletionPlan(roots);
          if (maintenance || closing) throw new Error('The server is busy. Ada will retry.');
          const operation = erase(randomUUID(), roots, deletion.fingerprint, path);
          maintenance = operation;
          try { await operation; } finally { maintenance = undefined; }
        }
        if (maintenance || closing || runtimeFailed) throw new Error('The server is busy. Ada will retry.');
        signal?.throwIfAborted();
        activeWrites++;
        try { const result = await persistence.transfer('mergeSnapshot', path, join(dataDirectory, 'assets'), secret); changes.emit('commit'); return result; }
        finally { activeWrites--; }
      };
      devices = new Devices(dataDirectory, persistence, merge, (request, response) => new Promise<void>((resolve, reject) => {
        const forwarded = forwardRequest({ host: '127.0.0.1', port: connection.port, method: request.method, path: request.url,
          headers: { Authorization: `Bearer ${token}`, ...(request.headers['content-type'] ? { 'Content-Type': request.headers['content-type'] } : {}), ...(request.headers['content-length'] ? { 'Content-Length': request.headers['content-length'] } : {}), ...(typeof request.headers['x-ada-plugin-host'] === 'string' ? { 'X-Ada-Plugin-Host': request.headers['x-ada-plugin-host'] } : {}) } }, upstream => {
          response.writeHead(upstream.statusCode ?? 503, { 'Content-Type': upstream.headers['content-type'] ?? 'application/json', 'Cache-Control': 'no-store' });
          void pipeline(upstream, response).then(resolve, reject);
        });
        forwarded.on('error', reject); response.once('close', () => forwarded.destroy()); request.pipe(forwarded);
      }), () => Boolean(maintenance || closing || runtimeFailed), { role: process.env.ADA_SERVER_ROLE === 'server' ? 'server' : 'client-server', ...(typeof options.devices === 'object' ? options.devices : {}), stage: async operation => {
        if (maintenance || closing || runtimeFailed) throw new Error('The server is finishing maintenance.');
        activeWrites++;
        try { await operation(); } finally { activeWrites--; }
      } });
      devicesReady = devices.initialize(); devicesReady.catch(error => console.error('Ada device connections:', error instanceof Error ? error.message : 'Initialization failed.'));
    }
    const api = {
    connection,
    runtime,
    get plugins() { return services.plugins.plugins; },
    get pluginManager() { return services.plugins.manager; },
    verifyPluginCompositionStartup(startup: PluginCompositionStartup) { return services.plugins.verifyPluginCompositionStartup(startup); },
    preparePluginResume() { return preparePlugins(); },
    switchReady(taskId: string, attemptId: string, request?: unknown, adapter?: string) { return persistence.work('runtimeSwitchReady', taskId, attemptId, request, adapter); },
    async prepareRuntimeSwitch() {
      await resuming;
      if (maintenance || closing || runtimeFailed) throw new Error('Runtime maintenance is already in progress.');
      switchingRuntime = true;
      const drain = async () => {
        while (activeWrites) await delay(10);
        await services.suspend(); preparedServices = undefined; resuming = undefined; await checkpoints.whenIdle();
        return checkpoints.create();
      };
      maintenance = drain();
      return await maintenance as Awaited<ReturnType<Checkpoints['create']>>;
    },
    async cancelRuntimeSwitch() { if (switchingRuntime) { await settleResume(); await services.close(); preparedServices = undefined; resuming = undefined; } },
    resumeRuntime() {
      if (closing) return Promise.reject(new Error('The server is closing.'));
      if (resuming) return resuming;
      const operation = (async () => { await preparePlugins(); if (closing) return; switchingRuntime = false; maintenance = undefined; services.resume(); void checkpoints.retain().catch(() => { /* Retention retries on the next checkpoint or settled runtime. */ }); })();
      resuming = operation; void operation.catch(() => undefined); return operation;
    },
    async close() {
      closing = true;
      await settleResume();
      await devicesReady?.catch(() => undefined);
      await devices?.close();
      sharedScreen.close();
      await maintenance?.catch(() => undefined);
      await services.close();
      for (const stream of streams) stream.destroy();
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
      await persistence.close();
    },
  };
  return api;
}
