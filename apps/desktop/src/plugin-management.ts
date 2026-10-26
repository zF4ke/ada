import { readStoredFile } from '../../../packages/security/src/files.ts';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { access, mkdir, readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import type { ConversationClient } from './conversation.ts';
import type { BuildComposition, PluginAsset, PluginBinding, PluginLibraryState, PluginManagementCommand, PluginOwnerActionContext, PluginRef, PluginSandboxView } from '../../../packages/protocol/src/plugins.ts';
import type { ThemeSelection } from '../../../packages/protocol/src/theme.ts';
import { PluginPackages } from '../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../packages/plugins/src/state.ts';
import { samePlugin } from '../../../packages/plugins/src/identity.ts';
import { PluginManager } from '../../server/src/plugins/manager.ts';
import { PluginRuntime } from '../../server/src/plugins/runtime.ts';
import { ownedPluginGit } from '../../server/src/plugins/git.ts';
import { processEnvironment } from '../../server/src/work/process.ts';
import { PluginBuildCoordinator } from '../../server/src/self-change/plugin-build.ts';
import { EngineState } from '../../server/src/self-change/engine-state.ts';
import { RuntimeReleases } from '../../server/src/self-change/releases.ts';
import { reviewPreparedPluginBuild } from './setup/plugin-preservation.ts';
import { ThemeService } from './theme-service.ts';
import { setMaterialTheme } from './material.ts';
import { sandboxDocuments } from './sandbox-views.ts';
import { desktopPluginReleaseDigest } from './plugin-release.ts';

export type DesktopPluginOptions = { directory: string; runtimeDirectory: string; nodeExecutable?: string; localServer(): boolean; client: Pick<ConversationClient, 'pluginRequest'>; guard(event: Electron.IpcMainInvokeEvent): void; parent: BrowserWindow };

async function gitExecutable(directory: string) {
  const environment = processEnvironment(directory), path = Object.entries(environment).find(([name]) => name.toLowerCase() === 'path')?.[1] ?? '';
  for (const entry of path.split(delimiter)) {
    const executable = resolve(entry.replace(/^"|"$/g, ''), 'git.exe');
    try { await access(executable); return executable; } catch { /* Continue through the configured toolchain and system PATH. */ }
  }
  throw new Error('Install Git or use a local plugin package.');
}

/** Local appearance has its own store. Server integrations always use the selected authenticated server. */
export async function registerPluginManagement(options: DesktopPluginOptions) {
  const { directory, runtimeDirectory, client, guard, parent } = options, lifetime = new AbortController();
  const metadata = JSON.parse(await readFile(join(__dirname, 'desktop.json'), 'utf8')) as { build: { version: string; sourceHash: string }; availableCompiledRefs?: PluginRef[]; composition?: BuildComposition };
  const engine = await new EngineState(directory).selection();
  const selectedRuntime = await new RuntimeReleases(directory).selection();
  const releaseDigest = desktopPluginReleaseDigest(directory, __dirname, metadata.build.sourceHash, selectedRuntime?.current ?? null, engine?.current ?? null);
  const packages = new PluginPackages(directory, { namespace: 'desktop-plugins', git: async (cwd, args, signal) => {
    if (!options.nodeExecutable) throw new Error('The local build runtime is unavailable. Use a local plugin package.');
    return ownedPluginGit(directory, await gitExecutable(directory), undefined, join(runtimeDirectory, 'plugin-git-worker.cjs'), options.nodeExecutable)(cwd, args, signal);
  } });
  const selections = new PluginSelections(directory, releaseDigest, 'desktop-plugins');
  const runtime = new PluginRuntime({ directory, packages, selections, nodeExecutable: options.nodeExecutable, workerPath: join(runtimeDirectory, 'plugin-worker.cjs'), suspended: true });
  const hostId = randomUUID();
  const documents = sandboxDocuments(parent);
  const manager = new PluginManager({ packages, selections, runtime, adaVersion: metadata.build.version, availableCompiledRefs: metadata.availableCompiledRefs ?? [],
    retainedPackages: async () => { try { const theme = JSON.parse((await readStoredFile(join(directory, 'desktop/theme.json'))).toString()); return theme.selection?.package ? [theme.selection.package] : []; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; } },
    host: { kind: 'desktop', id: hostId, local: true }, buildCompositionDigest: metadata.composition?.digest ?? null, buildComposition: metadata.composition, prepareBuild: new PluginBuildCoordinator(directory, { namespace: 'desktop-plugins', nodeExecutable: options.nodeExecutable }).prepareBuild });
  await manager.initialize();
  try { await manager.importBundled(runtimeDirectory, lifetime.signal); }
  catch (error) { await manager.close(); await runtime.close(); throw error; }
  if ((await selections.read()).active.releaseDigest === releaseDigest) await runtime.resume(releaseDigest);
  else manager.setRecovery('The desktop plugin selection belongs to another release. Its executable plugins are paused. Prepare a compatible update or restore the matching release.');
  const themes = new ThemeService(directory, async () => {
    const library = await manager.library();
    // A palette is validated data. Selecting colors must not activate package code or grants.
    return library.installed.filter(item => item.integrity !== 'invalid');
  });
  await themes.initialize();
  const updateTheme = () => {
    const state = themes.current(); setMaterialTheme(state);
    for (const view of BrowserWindow.getAllWindows()) if (!view.isDestroyed()) view.webContents.send('ada:theme-change', state);
  };
  themes.on('change', updateTheme); updateTheme();
  const unsubscribe = selections.subscribe(() => { void themes.refresh(); });
  await mkdir(join(directory, 'desktop'), { recursive: true });
  let themeTimer: ReturnType<typeof setTimeout> | undefined;
  const themeWatcher = watch(join(directory, 'desktop'), (_event, file) => {
    if (file?.toString() !== 'theme.json') return;
    clearTimeout(themeTimer); themeTimer = setTimeout(() => { void themes.initialize(); }, 50);
  });
  const selectionWatcher = watch(selections.root, (_event, file) => { if (file?.toString() === 'selection.json') void themes.refresh(); });
  const owner = (): PluginOwnerActionContext => ({ commandId: randomUUID(), owner: true, signal: lifetime.signal, authorize: async () => !lifetime.signal.aborted });
  const target = (host: unknown): 'server' | 'desktop' => { if (host === undefined || host === 'server') return 'server'; if (host === 'desktop') return 'desktop'; throw new Error('Choose a valid plugin host.'); };
  const library = async (host: 'server' | 'desktop') => {
    if (host === 'desktop') return manager.library();
    const value = await client.pluginRequest<PluginLibraryState>();
    return { ...value, host: { ...value.host, local: options.localServer() } };
  };
  ipcMain.handle('ada:plugins', (event, host?: unknown) => { guard(event); return library(target(host)); });
  const command = async (command: PluginManagementCommand, host: 'server' | 'desktop', expectedHostId: string) => {
    const destination = target(host);
    if (typeof expectedHostId !== 'string' || !expectedHostId || expectedHostId.length > 200) throw new Error('Refresh the current plugin host before making changes.');
    if (destination === 'server') return client.pluginRequest('/command', command, expectedHostId);
    if (expectedHostId !== hostId) throw new Error('The local plugin manager changed. Refresh before continuing.');
    if (command.kind === 'install' || command.kind === 'update' || command.kind === 'select' || command.kind === 'uninstall') return manager.submit(command, owner());
    return manager.manage(command, owner());
  };
  ipcMain.handle('ada:plugin-command', (event, value: PluginManagementCommand, host?: unknown, expectedHostId?: unknown) => {
    guard(event); if (typeof expectedHostId !== 'string') throw new Error('Refresh the current plugin host before making changes.');
    return command(value, target(host), expectedHostId);
  });
  const catalog = async (url: string, host: 'server' | 'desktop', expectedHostId: string, signal?: AbortSignal) => {
    if (typeof url !== 'string' || url.length > 4000) throw new Error('Enter a valid catalog URL.');
    const current = await library(host);
    if (current.host.id !== expectedHostId) throw new Error('The plugin host changed. Check for updates again.');
    const reading = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
    return host === 'desktop' ? manager.catalog(url, reading) : client.pluginRequest<import('../../../packages/protocol/src/plugins.ts').PluginCatalog>('/catalog', { url }, expectedHostId, reading);
  };
  ipcMain.handle('ada:plugin-catalog', async (event, url: unknown, host?: unknown) => {
    guard(event); if (typeof url !== 'string' || url.length > 4000) throw new Error('Enter a valid catalog URL.');
    if (target(host) === 'desktop') return manager.catalog(url, lifetime.signal);
    const current = await library('server'); guard(event);
    return client.pluginRequest('/catalog', { url }, current.host.id);
  });
  ipcMain.handle('ada:plugin-asset', async (event, reference: PluginRef, path: string, host: unknown, expectedHostId: string) => {
    guard(event); const destination = target(host);
    if (typeof path !== 'string' || typeof expectedHostId !== 'string') throw new Error('Invalid plugin artwork request.');
    if (destination === 'desktop' && expectedHostId !== hostId) throw new Error('Refresh the local plugin library.');
    const asset = destination === 'desktop' ? await manager.asset(reference, path) : await client.pluginRequest<PluginAsset>('/asset', { reference, path }, expectedHostId);
    guard(event);
    if (!['image/svg+xml', 'image/png', 'image/webp', 'image/gif'].includes(asset.mediaType) || typeof asset.base64 !== 'string' || asset.base64.length > 350000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(asset.base64)) throw new Error('Invalid plugin artwork.');
    const bytes = Buffer.from(asset.base64, 'base64');
    if (bytes.length > 256 * 1024 || bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error('Plugin artwork bytes changed.');
    return `data:${asset.mediaType};base64,${asset.base64}`;
  });
  ipcMain.handle('ada:plugin-view', async (event, binding: PluginBinding, viewId: string, host: unknown, expectedHostId: string) => {
    guard(event); const destination = target(host);
    if (typeof viewId !== 'string' || typeof expectedHostId !== 'string') throw new Error('Invalid plugin view.');
    if (destination === 'desktop' && expectedHostId !== hostId) throw new Error('Refresh the local plugin library.');
    const view = destination === 'desktop' ? await manager.view(binding, viewId) : await client.pluginRequest<PluginSandboxView>('/view', { binding, viewId }, expectedHostId);
    guard(event);
    return { title: view.title, actions: view.actions, url: documents.open(event.sender.id, view.html) };
  });
  ipcMain.handle('ada:plugin-view-close', (event, url: string) => { guard(event); documents.close(event.sender.id, url); });
  ipcMain.handle('ada:plugin-source', async (event, kind: unknown, host?: unknown) => {
    guard(event); const destination = target(host);
    if (kind !== 'local' && kind !== 'archive') throw new Error('Choose a folder or plugin package.');
    if (destination === 'server' && !options.localServer()) throw new Error('Choose local files on the server PC, or install from a Git URL or catalog here.');
    const picked = await dialog.showOpenDialog(parent, { title: kind === 'local' ? 'Choose a plugin folder' : 'Choose an Ada plugin package', properties: [kind === 'local' ? 'openDirectory' : 'openFile'], ...(kind === 'archive' ? { filters: [{ name: 'Ada plugins', extensions: ['ada-plugin'] }] } : {}) });
    guard(event);
    if (picked.canceled || !picked.filePaths[0]) return null;
    return { kind, path: picked.filePaths[0] };
  });
  ipcMain.handle('ada:plugin-link', async (event, binding: PluginBinding, text: unknown, host?: unknown, expectedHostId?: string) => {
    guard(event); if (typeof text !== 'string' || text.length > 16000) throw new Error('Invalid plugin link.');
    const state = await library(target(host));
    if (expectedHostId !== undefined && state.host.id !== expectedHostId) throw new Error('The plugin host changed. Refresh before opening this link.');
    const item = state.installed.find(item => samePlugin(item.reference, binding.package));
    const selected = state.state.active.packages.find(item => samePlugin(item.package, binding.package));
    if (!item || !selected?.enabled || binding.generation !== state.state.active.generation || binding.grantRevision !== selected.grantRevision || binding.releaseDigest !== state.state.active.releaseDigest) throw new Error('The plugin connection changed. Refresh before opening this link.');
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !item.manifest.externalLinks?.includes(url.origin)) throw new Error("This link is outside the plugin's declared sign-in sites.");
    guard(event); await shell.openExternal(url.toString());
  });
  const themeReader = (event: Electron.IpcMainInvokeEvent) => {
    const frame = event.senderFrame, url = frame?.url;
    const document = url?.split('?')[0];
    if (frame !== event.sender.mainFrame || !BrowserWindow.fromWebContents(event.sender) || !document || document !== 'ada://app/index.html' && document !== pathToFileURL(join(__dirname, 'renderer', 'index.html')).toString()) throw new Error('Invalid theme reader.');
    return themes.current();
  };
  ipcMain.handle('ada:theme-current', themeReader);
  ipcMain.handle('ada:theme-select', async (event, selection: ThemeSelection | null) => {
    guard(event);
    if (selection) {
      const state = await manager.library(), item = state.installed.find(item => samePlugin(item.reference, selection.package));
      if (!item || item.integrity === 'invalid' || !item.manifest.contributes.themes?.some(theme => theme.id === selection.themeId)) throw new Error('Choose an available installed theme on this PC.');
    }
    return themes.select(selection);
  });
  ipcMain.handle('ada:plugin-review', async (event, host: unknown, pendingId: unknown, generation: unknown) => {
    guard(event); const destination = target(host);
    if (typeof pendingId !== 'string' || !Number.isSafeInteger(generation)) throw new Error('Refresh the prepared plugin change.');
    const before = await library(destination);
    if (destination === 'server' && !before.host.local) throw new Error('Review this build on the server PC. A client cannot update a remote server.');
    if (before.state.pending?.id !== pendingId || before.state.active.generation !== generation || before.state.pending.status !== 'ready') throw new Error('The prepared plugin selection changed. Refresh before continuing.');
    const prepared = await reviewPreparedPluginBuild(directory, destination === 'desktop' ? 'desktop-plugins' : 'plugins', pendingId, generation as number);
    const after = await library(destination);
    if (after.host.id !== before.host.id || destination === 'server' && !after.host.local) throw new Error('The connected server changed. Review the current host before continuing.');
    guard(event);
    const child = spawn(prepared.executable, prepared.args, { cwd: dirname(prepared.executable), stdio: 'ignore', detached: true, windowsHide: false, env: prepared.environment });
    await new Promise<void>((accept, reject) => { child.once('spawn', accept); child.once('error', reject); }); child.unref();
  });
  return { manager, themes, library, catalog, command, async close() { lifetime.abort(); unsubscribe(); clearTimeout(themeTimer); themeWatcher.close(); selectionWatcher.close(); themes.off('change', updateTheme); await manager.close(); if (!await runtime.close()) throw new Error('A local plugin process has not finished closing.'); } };
}
