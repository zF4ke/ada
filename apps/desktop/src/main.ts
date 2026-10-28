import { parseNavigationShortcuts } from '../../../packages/protocol/src/navigation.ts';
import { defaultDisplay, parseDisplayPreferences } from '../../../packages/protocol/src/display.ts';
import { displayWindowSize } from './display-geometry.ts';
import { DesktopAlerts } from './desktop-alerts.ts';
import { registerExternalProjects } from './external-projects.ts';
import { registerThreadHistory } from './thread-history.ts';
import { registerPluginManagement } from './plugin-management.ts';
import { registerUpdates } from './update-management.ts';
import type { UpdateService } from './updates/service.ts';
import { groupPluginUpdates } from '../../../packages/protocol/src/updates.ts';
import { defaultAlerts, parseAlertPreferences } from '../../../packages/protocol/src/desktop-alerts.ts';
import { lstat, realpath } from 'node:fs/promises';
import { registerAttachments } from './attachment-bridge.ts';
import { createNavigationWindow } from './navigation-window.ts';
import modelCheck from '../../../resources/prompts/model-check.md';
import mergeInstructions from '../../../resources/prompts/update-merge.md';
import { PersonalSource } from '../../server/src/self-change/personal-source.ts';
import { app, BrowserWindow, shell, dialog, globalShortcut, ipcMain, Menu, net, Notification, protocol, session, Tray, screen, nativeImage } from 'electron';
import { unreadBitmap } from './unread-badge.ts';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConversationClient } from './conversation.ts';
import { LocalStateStore } from './local-state.ts';
import { ReminderDelivery } from './reminder-delivery.ts';
import { showNativeNotice } from './native-notices.ts';
import { ensureServer } from './connection.ts';
import { registerManagement } from './management.ts';
import { readInstallation } from './installation.ts';
import { RemoteConnection } from './remote-connection.ts';
import { attachPresentation } from './presentation.ts';
import { randomUUID } from 'node:crypto';
import type { ModelState } from '../../../packages/protocol/src/models.ts';
import { parseToolkitCommand } from '../../../packages/protocol/src/toolkit.ts';
import { attachScreenSharing } from './screen-sharing.ts';
import { attachShareCompanion } from './share-companion.ts';
import { attachToolkitViews } from './toolkit-views.ts';
import { attachPinnedWindows } from './pinned-windows.ts';
import { attachArtifactWindows } from './artifact-windows.ts';
import { openTaskCount } from './task-attention.ts';
import type { ScreenShare } from '../../../packages/protocol/src/screen-sharing.ts';
import { holdDraftWriter } from '../../server/src/security/configuration-lock.ts';

const dataDirectory = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
app.setPath('userData', join(dataDirectory, 'desktop'));
const ownsInstance = app.hasSingleInstanceLock();
let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let client: ConversationClient | undefined;
let localState: LocalStateStore | undefined;
let desktopPlugins: Awaited<ReturnType<typeof registerPluginManagement>> | undefined;
let updates: UpdateService | undefined;
let quitting = false;
let readyToQuit = false;
let prepareOpen: (() => void) | undefined;
let screenSharing: ReturnType<typeof attachScreenSharing> | undefined;
const defaultShortcut = 'Control+Shift+Space';
let shortcut = defaultShortcut;

function show() {
  if (window && !window.isVisible()) prepareOpen?.();
  if (window?.isMinimized()) window.restore();
  window?.show(); window?.moveTop(); window?.focus();
}
async function hide() {
  try { await localState?.flush(); window?.hide(); }
  catch { show(); dialog.showErrorBox('Your latest input could not be saved', 'Ada will stay open. Try editing or saving your input again.'); }
}
async function main() {
  await app.whenReady();
  const draftWriter = await holdDraftWriter(dataDirectory);
  app.once('will-quit', () => draftWriter.close());
  app.setAppUserModelId('Ada.Desktop');
  Menu.setApplicationMenu(null);
  session.defaultSession.setSpellCheckerLanguages(['en-US', 'pt-PT']);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  protocol.handle('ada', request => {
    const url = new URL(request.url);
    if (url.host !== 'app' || !['/index.html','/renderer.js','/renderer.css'].includes(url.pathname)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(join(__dirname, 'renderer', url.pathname.slice(1))).toString());
  });
  const local = new LocalStateStore(join(dataDirectory, 'desktop', 'input.json'));
  await local.load();
  localState = local;
  shortcut = local.read().shortcut ?? defaultShortcut;
  const runtimeDirectory = app.isPackaged ? join(process.resourcesPath, 'server') : join(__dirname, '..', 'server');
  const pluginHostDirectory = join(__dirname, '..', 'plugin-host');
  const nodePath = app.isPackaged ? join(runtimeDirectory, 'node.exe') : process.env.ADA_NODE_PATH;
  const installation = await readInstallation(dataDirectory);
  const remote = new RemoteConnection(dataDirectory);
  if (installation.components.server && !nodePath) throw new Error('Start development with npm start so the standalone Node runtime is selected.');
  client = new ConversationClient(local, signal => installation.components.server ? ensureServer(dataDirectory, nodePath!, join(runtimeDirectory, 'main.cjs'), signal) : remote.connect(signal));
  const conversation = client;
  const initialArea = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const initialDisplay = local.read().display ?? defaultDisplay, initialSize = displayWindowSize(initialDisplay, initialArea);
  window = new BrowserWindow({
    width: initialSize.width, height: initialDisplay.fitToContent ? 76 : initialSize.height, minWidth: Math.min(460, initialSize.width), minHeight: 76, show: false,
    x: Math.round(initialArea.x + (initialArea.width - initialSize.width) / 2), y: Math.round(initialArea.y + Math.min(initialArea.height * .22, initialArea.height - initialSize.height)),
    title: 'Ada', frame: false, backgroundColor: '#08090a',
    icon: join(__dirname, 'assets', 'ada.ico'),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const view = window;
  let companion: ReturnType<typeof attachShareCompanion> | undefined;
  view.setAlwaysOnTop(Boolean(local.read().keepOpen));
  view.webContents.setZoomMode('isolated');
  view.webContents.setZoomFactor(initialDisplay.interfaceScale / 100);
  view.webContents.on('did-finish-load', () => view.webContents.setZoomFactor((local.read().display ?? defaultDisplay).interfaceScale / 100));
  const presentation = attachPresentation(view, () => local.read().display ?? defaultDisplay);
  prepareOpen = () => { if (!companion?.active()) presentation.reading(Boolean(local.read().openExpanded), true); };
  ipcMain.handle('ada:window-expanded', event => { guard(event); return presentation.expanded(); });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  view.on('close', event => { if (!readyToQuit) { event.preventDefault(); if (!quitting) void hide(); } });
  view.webContents.on('render-process-gone', () => { if (!quitting) void view.loadURL('ada://app/index.html'); });
  const guard = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== view.webContents || event.senderFrame !== view.webContents.mainFrame || event.senderFrame.url !== 'ada://app/index.html') throw new Error('Invalid desktop sender.');
  };
  desktopPlugins = await registerPluginManagement({ directory: dataDirectory, runtimeDirectory: pluginHostDirectory, nodeExecutable: join(pluginHostDirectory, 'node.exe'), localServer: () => installation.components.server && conversation.scheduleHost() === 'local', client: conversation, guard, parent: view });
  const updateTray = (share: ScreenShare | null) => {
    companion?.setShare(share);
    tray?.setToolTip(share ? `Ada sharing ${share.name}` : 'Ada');
    tray?.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Ada', click: show }, ...(share ? [{ label: `Stop sharing ${share.name}`, click: () => { void screenSharing?.stop(); } }] : []), { type: 'separator' }, { label: 'Quit desktop', click: () => app.quit() }]));
  };
  screenSharing = attachScreenSharing(view, session.defaultSession, conversation, guard, updateTray);
  let pinned: ReturnType<typeof attachPinnedWindows> | undefined;
  const toolkitViews = attachToolkitViews(view, conversation, event => { if (!pinned?.accepts(event)) guard(event); });
  ipcMain.handle('ada:state', event => { guard(event); return conversation.state(); });
  ipcMain.handle('ada:devices', event => { guard(event); return installation.components.server ? conversation.deviceRequest() : remote.state(); });
  ipcMain.handle('ada:device-command', async (event, command: import('../../../packages/protocol/src/devices.ts').DevicesCommand) => { guard(event); if (installation.components.server) return conversation.deviceRequest(command); const next = await remote.command(command); conversation.retry(); return next; });
  registerManagement(view, dataDirectory, guard, restartDesktop);
  registerExternalProjects(dataDirectory, guard);
  registerThreadHistory(guard, (path, payload) => conversation.threadHistoryRequest(path, payload));
  ipcMain.handle('ada:toolkit', event => { guard(event); return conversation.toolkit(); });
  ipcMain.handle('ada:toolkit-action', (event, command: unknown) => { guard(event); return conversation.runToolkit(parseToolkitCommand(command)); });
  ipcMain.handle('ada:checkpoints', event => { guard(event); return conversation.checkpointRequest(); });
  ipcMain.handle('ada:runtime-state', event => { guard(event); return conversation.runtimeState(); });
  ipcMain.handle('ada:runtime-restore', (event, id: string, expected: import('../../../packages/protocol/src/self-change.ts').ReleaseReference | null, engine?: boolean, target?: import('../../../packages/protocol/src/self-change.ts').ReleaseReference | null) => { guard(event); return conversation.restoreRuntime(id, expected, engine, target); });
  ipcMain.handle('ada:deletion-preview', (event, roots: string[]) => { guard(event); return conversation.deletionRequest('plan', { roots }); });
  ipcMain.handle('ada:deletion-erase', (event, request: unknown) => { guard(event); return conversation.deletionRequest('erase', request); });
  ipcMain.handle('ada:checkpoint-create', (event, id: string) => { guard(event); return conversation.checkpointRequest('', { id }); });
  ipcMain.handle('ada:checkpoint-pin', (event, id: string, pinned: boolean) => { guard(event); return conversation.checkpointRequest('/pin', { id, pinned }); });
  ipcMain.handle('ada:checkpoint-remove', (event, id: string) => { guard(event); return conversation.checkpointRequest('/remove', { id }); });
  ipcMain.handle('ada:restore-preview', (event, checkpointId: string) => { guard(event); return conversation.checkpointRequest('/restore-preview', { checkpointId }); });
  ipcMain.handle('ada:restore-memory', (event, id: string, checkpointId: string) => { guard(event); return conversation.checkpointRequest('/restore', { id, checkpointId }); });
  ipcMain.handle('ada:restore-models-preview', (event, checkpointId: string) => { guard(event); return conversation.checkpointRequest('/models-preview', { checkpointId }); });
  ipcMain.handle('ada:restore-models', (event, checkpointId: string, expected: string) => { guard(event); return conversation.checkpointRequest('/models-restore', { checkpointId, expected }); });
  ipcMain.handle('ada:draft', (event, text: string) => { guard(event); return local.saveDraft(text); });
  registerAttachments(ipcMain, guard, local, join(dataDirectory, 'assets'));
  ipcMain.handle('ada:submit', (event, text: string, targetTaskId?: string, attachments?: import('../../../packages/protocol/src/attachments.ts').Attachment[]) => { guard(event); return conversation.submit(text, targetTaskId, attachments); });
  ipcMain.handle('ada:target-task', (event, id?: string) => { guard(event); return conversation.targetTask(id); });
  ipcMain.handle('ada:retry-input', (event, id: string) => { guard(event); return conversation.retryInput(id); });
  ipcMain.handle('ada:stop-input', (event, id: string) => { guard(event); return conversation.stopInput(id); });
  ipcMain.handle('ada:conversation-context', event => { guard(event); return conversation.conversationContext(); });
  ipcMain.handle('ada:conversation-progress', event => { guard(event); return conversation.conversationProgress(); });
  ipcMain.handle('ada:dismissed-conversation', (event, before?: number, query?: string) => { guard(event); return conversation.dismissedConversation(before, query); });
  ipcMain.handle('ada:inspect-input', (event, id: string) => { guard(event); return conversation.inspectInput(id); });
  ipcMain.handle('ada:knowledge-neighborhood', (event, id: string, revision?: string, after?: number) => { guard(event); return conversation.knowledgeNeighborhood(id, revision, after); });
  ipcMain.handle('ada:knowledge-graph-search', (event, query: string, kind?: string, after?: number) => { guard(event); return conversation.knowledgeGraphSearch(query, kind, after); });
  ipcMain.handle('ada:knowledge-ability', (event, id: string, after?: number) => { guard(event); return conversation.knowledgeAbility(id, after); });
  ipcMain.handle('ada:knowledge-history', (event, id: string, before?: number) => { guard(event); return conversation.knowledgeHistory(id, before); });
  ipcMain.handle('ada:knowledge-processing', (event, id: string) => { guard(event); return conversation.knowledgeProcessing(id); });
  ipcMain.handle('ada:recall-receipts', (event, scope, before?: number) => { guard(event); return conversation.recallReceipts(scope, before); });
  ipcMain.handle('ada:recall-receipt', (event, id: string) => { guard(event); return conversation.recallReceipt(id); });
  ipcMain.handle('ada:memory-reviews', (event, before?: number) => { guard(event); return conversation.memoryReviews(before); });
  ipcMain.handle('ada:memory-review-configure', (event, configuration: boolean | import('../../../packages/protocol/src/memory-reviews.ts').MemoryReviewConfiguration) => { guard(event); return conversation.memoryReviews(undefined, configuration); });
  ipcMain.handle('ada:schedules', (event, before?: number, includeFinished?: boolean) => { guard(event); return conversation.schedules(before, includeFinished); });
  ipcMain.handle('ada:schedule-control', (event, command: import('../../../packages/protocol/src/schedules.ts').ScheduleControl) => { guard(event); return conversation.controlSchedule(command); });
  ipcMain.handle('ada:reminder-acknowledge', (event, id: string) => { guard(event); return conversation.acknowledgeReminder(id); });
  ipcMain.handle('ada:pending-reminders', (event, after?: number) => { guard(event); return conversation.pendingReminders(after); });
  ipcMain.handle('ada:recent-reminders', (event, before?: number) => { guard(event); return conversation.recentReminders(before); });
  ipcMain.handle('ada:memory-insights', (event, after?: number) => { guard(event); return conversation.memoryInsights(after); });
  ipcMain.handle('ada:memory-insight-dismiss', (event, id: string) => { guard(event); return conversation.acknowledgeMemoryInsight(id); });
  ipcMain.handle('ada:knowledge-record', (event, id: string, revision?: string) => { guard(event); return conversation.knowledgeRecord(id, revision); });
  ipcMain.handle('ada:reveal-knowledge-asset', async (event, id: string, revision: string) => {
    guard(event);
    const record = await conversation.knowledgeRecord(id, revision);
    if (!installation.components.server) throw new Error('This file is stored on the remote server. Open it from a PC with a synced server copy.');
    const asset = record.content;
    if (asset.kind !== 'asset' || !/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('This record has no stored file.');
    const root = join(dataDirectory, 'assets'), folder = join(root, asset.hash.slice(0, 2)), file = join(folder, asset.hash);
    for (const path of [root, folder, file]) if ((await lstat(path)).isSymbolicLink()) throw new Error('The stored file has moved.');
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size !== asset.bytes) throw new Error('The stored file is missing or has changed.');
    shell.showItemInFolder(await realpath(file));
  });
  ipcMain.handle('ada:knowledge-browse', (event, query: string, kind?: string, after?: number) => { guard(event); return conversation.browseKnowledge(query, kind, after); });
  ipcMain.handle('ada:source-imports', (event, after?: number) => { guard(event); return conversation.sourceImports(after); });
  ipcMain.handle('ada:task-context', (event, id: string) => { guard(event); return conversation.taskContext(id); });
  ipcMain.handle('ada:task-progress', (event, id: string) => { guard(event); return conversation.taskProgress(id); });
  ipcMain.handle('ada:task-thread', (event, id: string, before?: number, watch?: string[]) => { guard(event); return conversation.taskThread(id, before, watch); });
  ipcMain.handle('ada:task-thread-evidence', (event, id: string, operation: string, query?: import('../../../packages/protocol/src/task-thread.ts').TaskThreadEvidenceQuery) => { guard(event); return conversation.taskThreadEvidence(id, operation, query); });
  ipcMain.handle('ada:task-thread-expand', (event, expanded: boolean, reducedMotion = false) => { guard(event); presentation.reading(expanded, reducedMotion); });
  ipcMain.handle('ada:index-status', event => { guard(event); return conversation.indexStatus(); });
  ipcMain.handle('ada:index-retry', event => { guard(event); return conversation.retryIndex(); });
  ipcMain.handle('ada:dismiss-input', (event, id: string) => { guard(event); return conversation.dismissInput(id); });
  ipcMain.handle('ada:dismiss-task-answer', (event, id: string) => { guard(event); return conversation.dismissTaskAnswer(id); });
  ipcMain.handle('ada:restore-task-answer', (event, id: string) => { guard(event); return conversation.restoreTaskAnswer(id); });
  ipcMain.handle('ada:dismiss-all-tasks', event => { guard(event); return conversation.dismissAllTasks(); });
  ipcMain.handle('ada:dismiss-task', (event, id: string) => { guard(event); return conversation.dismissTask(id); });
  ipcMain.handle('ada:restore-task', (event, id: string) => { guard(event); return conversation.restoreTask(id); });
  ipcMain.handle('ada:dismiss-all-inputs', (event, insightIds?: string[]) => { guard(event); return conversation.dismissAllInputs(insightIds); });
  ipcMain.handle('ada:restore-input', (event, id: string) => { guard(event); return conversation.restoreInput(id); });
  ipcMain.handle('ada:retry', event => { guard(event); conversation.retry(); });
  ipcMain.handle('ada:hide', async event => { guard(event); await hide(); });
  ipcMain.handle('ada:fit', (event, height: number, reducedMotion: boolean, contentRevision?: string) => { guard(event); presentation.fit(height, reducedMotion, contentRevision); });
  ipcMain.handle('ada:costs', (event, dayStart: string) => { guard(event); return conversation.modelRequest(`/costs?dayStart=${encodeURIComponent(dayStart)}`); });
  ipcMain.handle('ada:accounting-history', (event, id: string, before?: number) => { guard(event); return conversation.modelRequest(`/accounting?${new URLSearchParams({ id, ...(before !== undefined ? { before: String(before) } : {}) })}`); });
  ipcMain.handle('ada:models', (event, refresh: boolean) => { guard(event); return conversation.modelRequest(refresh ? '/refresh' : '', undefined, Boolean(refresh)); });
  ipcMain.handle('ada:embedding-metadata', event => { guard(event); return conversation.modelRequest('/embedding/refresh', undefined, true); });
  ipcMain.handle('ada:model-configure', async (event, configuration: unknown, expectedRevision?: string) => {
    guard(event);
    try { return await conversation.modelRequest('/configuration', configuration, true, expectedRevision); }
    catch (error) { if (error instanceof Error && 'code' in error && error.code === 'configuration_changed') return { configurationConflict: true }; throw error; }
  });
  ipcMain.handle('ada:local-models', (event, baseUrl: string) => { guard(event); return conversation.modelRequest('/local/discover', { baseUrl }, true); });
  ipcMain.handle('ada:model-key', (event, key: unknown) => { guard(event); return conversation.modelRequest('/key', key, true); });
  ipcMain.handle('ada:zen-key', (event, input: unknown) => { guard(event); return conversation.modelRequest('/zen/key', input, true); });
  ipcMain.handle('ada:web-search', (event, key?: string) => { guard(event); return conversation.modelRequest('/search', key === undefined ? undefined : { key }, key !== undefined); });
  ipcMain.handle('ada:media-connection', (event, input) => { guard(event); return conversation.mediaConnection(input); });
  const personalSource = new PersonalSource(dataDirectory);
  ipcMain.handle('ada:personal-source', (event, input) => {
    guard(event);
    if (!installation.components.server) throw new Error('Manage source on the PC running your Ada server. Remote source changes are not enabled.');
    return input === undefined ? personalSource.state() : personalSource.command(input);
  });
  ipcMain.handle('ada:prepare-source-update', async event => {
    guard(event);
    if (!installation.components.server) throw new Error('Prepare updates on the PC running your Ada server.');
    const settings = await personalSource.read();
    await conversation.submit(`${mergeInstructions}\n\nSource facts:\n${JSON.stringify({ upstream: 'https://github.com/zF4ke/ada', personalSource: settings, request: 'Inspect available upstream updates and prepare a combined candidate from the current running source.' })}`);
  });
  ipcMain.handle('ada:conversation-older', event => { guard(event); return conversation.olderConversation(); });
  ipcMain.handle('ada:conversation-latest', event => { guard(event); return conversation.latestConversation(); });
  ipcMain.handle('ada:zen-review-charge', event => { guard(event); return conversation.modelRequest('/zen/review-charge', undefined, true); });
  ipcMain.handle('ada:model-test', async (event, model: string) => {
    guard(event);
    const state = await conversation.modelRequest<ModelState>('');
    if (model !== state.configuration.selected) throw new Error('Select this model before testing it.');
    return conversation.modelRequest('/invoke', { id: randomUUID(), model, messages: [{ role: 'user', content: modelCheck }] }, true);
  });
  ipcMain.handle('ada:model-attempt', (event, id: string) => { guard(event); return conversation.modelRequest(`/attempt?id=${encodeURIComponent(id)}`); });
  ipcMain.handle('ada:model-cancel', (event, id: string) => { guard(event); return conversation.modelRequest('/cancel', id, true); });
  ipcMain.handle('ada:task-answer', (event, id: string, revision: number, questionId: string, answer: import('../../../packages/protocol/src/questions.ts').OwnerAnswer) => { guard(event); return conversation.answerTask(id, revision, questionId, answer); });
  ipcMain.handle('ada:task-control', (event, id: string, revision: number, kind: 'stop' | 'pause' | 'resume') => { guard(event); return conversation.controlTask(id, revision, kind); });
  ipcMain.handle('ada:task-browser', (event, id: string) => { guard(event); return conversation.showTaskBrowser(id); });
  conversation.on('state', state => { if (!view.isDestroyed()) view.webContents.send('ada:state-change', state); });
  // Tray entry keeps a dismissed window discoverable even if the shortcut is occupied.
  tray = new Tray(join(__dirname, 'assets', 'ada.ico'));
  tray.setToolTip('Ada');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Ada', click: show }, { type: 'separator' }, { label: 'Quit desktop', click: () => app.quit() }]));
  tray.on('click', show);
  const navigation = await createNavigationWindow(view, hide, () => readyToQuit, initialDisplay.interfaceScale / 100);
  updates = await registerUpdates(view, dataDirectory, desktopPlugins, guard, state => navigation.setUpdates(Number(Boolean(state.ada)) + groupPluginUpdates(state.plugins).length));
  let updateEpoch = conversation.state().connectionEpoch;
  conversation.on('state', state => { if (state.connectionEpoch !== updateEpoch) { updateEpoch = state.connectionEpoch; updates?.connectionChanged(); } });
  navigation.setShortcuts(local.read().navigationShortcuts ?? {});
  ipcMain.handle('ada:navigation-shortcuts', async (event, raw: unknown) => {
    guard(event); const shortcuts = parseNavigationShortcuts(raw);
    await local.change(state => ({ ...state, navigationShortcuts: shortcuts }));
    navigation.setShortcuts(shortcuts); view.webContents.send('ada:state-change', conversation.state());
  });
  if (!installation.components.server && await remote.needsSetup()) navigation.navigate('devices');
  companion = attachShareCompanion(view, presentation, navigation, () => Boolean(local.read().keepOpen));
  const notices = new Set<Notification>();
  let alertHost = '';
  const foreground = () => view.isVisible() && !view.isMinimized() && (view.isFocused() || navigation.focused());
  const alerts = new DesktopAlerts(local, foreground, (alert, preferences) => {
    if (!preferences.muted && preferences.volume > 0) view.webContents.send('ada:alert-sound', { sound: alert.kind === 'tasks' ? preferences.taskSound : preferences.messageSound, volume: preferences.volume });
    if (!preferences[alert.kind] || foreground() || !Notification.isSupported()) return;
    const notice = new Notification({ title: alert.question ? 'Ada needs your answer' : alert.failed ? 'Ada could not finish a task' : alert.kind === 'tasks' ? 'Ada finished a task' : 'Ada', body: alert.text.split('\n')[0]!.slice(0, 180), silent: true, icon: join(__dirname, 'assets', 'ada.ico') });
    notices.add(notice); notice.on('close', () => notices.delete(notice));
    notice.on('click', () => { navigation.navigate(alert.kind === 'tasks' ? 'tasks' : 'conversation'); show(); }); notice.show();
  }, count => {
    if (view.isDestroyed()) return;
    const title = count ? `Ada (${count})` : 'Ada'; view.setTitle(title); tray?.setToolTip(title);
    if (process.platform === 'darwin' || process.platform === 'linux') app.setBadgeCount(count);
    if (process.platform === 'win32') view.setOverlayIcon(count ? nativeImage.createFromBitmap(unreadBitmap(count), { width: 32, height: 32 }) : null, count ? `${count} unread alerts` : 'No unread alerts');
  });
  const alertFailure = (error: unknown) => console.error('Desktop alert state could not be saved.', error);
  conversation.on('alert-baseline', (host, snapshot) => { alertHost = host; void alerts.seed(host, snapshot).catch(alertFailure); });
  conversation.on('alert-event', (host, event) => { void alerts.event(host, event).catch(alertFailure); });
  view.on('page-title-updated', event => event.preventDefault());
  view.on('focus', () => { if (alertHost) void alerts.read(alertHost).catch(alertFailure); });
  navigation.rail.on('focus', () => { if (alertHost) void alerts.read(alertHost).catch(alertFailure); });
  ipcMain.handle('ada:alert-settings', event => { guard(event); return local.read().alertPreferences ?? defaultAlerts; });
  ipcMain.handle('ada:alert-settings-save', async (event, value: unknown) => { guard(event); const preferences = parseAlertPreferences(value); await local.change(state => ({ ...state, alertPreferences: preferences })); return preferences; });
  let reminderTimer: ReturnType<typeof setTimeout> | undefined;
  let remindersClosed = false;
  const reminderDelivery = new ReminderDelivery(conversation, local, () => !remindersClosed && Notification.isSupported(), preferences => {
    if (!view.isDestroyed()) view.webContents.send('ada:alert-sound', { sound: preferences.messageSound, volume: preferences.volume });
  }, (reminder, failedAfterAdmission) => showNativeNotice(() => {
    const notice = new Notification({ title: 'Ada reminder', body: reminder.text.slice(0, 180), silent: true, icon: join(__dirname, 'assets', 'ada.ico') });
    notices.add(notice);
    notice.on('close', () => notices.delete(notice));
    notice.on('failed', () => notices.delete(notice));
    notice.on('click', () => { navigation.navigate('conversation'); view.webContents.send('ada:latest-messages'); show(); });
    return notice;
  }, 10000, error => { void failedAfterAdmission(error).catch(alertFailure); }));
  const pollReminders = async () => {
    try {
      if (conversation.state().connection !== 'connected') return;
      await reminderDelivery.poll();
      if (remindersClosed) return;
      const insights = await conversation.memoryInsights(0, 'notified');
      for (const insight of insights.items) {
        if (remindersClosed || !Notification.isSupported()) break;
        await conversation.acknowledgeMemoryInsight(insight.id, 'notified');
        const notice = new Notification({ title: 'Ada', body: insight.text.slice(0, 180), icon: join(__dirname, 'assets', 'ada.ico') });
        notices.add(notice); notice.on('close', () => notices.delete(notice));
        notice.on('click', () => { navigation.navigate('conversation'); show(); }); notice.show();
      }
    } catch (error) { console.error('Reminder delivery could not complete.', error instanceof Error ? error.name : 'Unknown error'); }
    finally { if (!remindersClosed) reminderTimer = setTimeout(() => void pollReminders(), 2000); }
  };
  app.once('will-quit', () => { remindersClosed = true; clearTimeout(reminderTimer); });
  void pollReminders();
  conversation.on('state', state => navigation.setOpenTasks(openTaskCount(state.snapshot.tasks ?? [])));
  pinned = attachPinnedWindows(view, conversation, guard, toolkitViews.attach, () => { navigation.navigate('tasks'); show(); });
  attachArtifactWindows(view, conversation, guard);
  const toggle = () => { if (view.isVisible() && (view.isFocused() || navigation.focused())) void hide(); else show(); };
  const registerShortcut = (accelerator: string) => {
    if (accelerator.includes('Super+')) throw new Error('Windows-key shortcuts are reserved by Windows. Use Ctrl or Alt.');
    if (!/^(?:(?:CommandOrControl|Control|Alt|Shift)\+){1,4}(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-2]))$/.test(accelerator) ||
      !/(?:CommandOrControl|Control|Alt)\+/.test(accelerator)) throw new Error('Use Ctrl or Alt with a letter, number, Space, or F key.');
    if (!globalShortcut.register(accelerator, toggle)) throw new Error('Windows or another app is using that shortcut. Choose another.');
  };
  try { registerShortcut(shortcut); }
  catch { shortcut = defaultShortcut; registerShortcut(shortcut); }
  ipcMain.handle('ada:set-shortcut', async (event, accelerator: string) => {
    guard(event);
    if (accelerator === shortcut) return;
    registerShortcut(accelerator);
    try { await local.change(state => ({ ...state, shortcut: accelerator })); }
    catch (error) { globalShortcut.unregister(accelerator); throw error; }
    globalShortcut.unregister(shortcut); shortcut = accelerator;
    view.webContents.send('ada:state-change', conversation.state());
  });
  ipcMain.handle('ada:keep-open', async (event, value: boolean) => {
    guard(event);
    if (typeof value !== 'boolean') throw new Error('Invalid window setting.');
    await local.change(state => ({ ...state, keepOpen: value }));
    if (!companion?.active()) view.setAlwaysOnTop(value);
    view.webContents.send('ada:state-change', conversation.state());
  });
  ipcMain.handle('ada:open-expanded', async (event, value: boolean) => {
    guard(event);
    if (typeof value !== 'boolean') throw new Error('Invalid opening size.');
    await local.change(state => ({ ...state, openExpanded: value }));
    view.webContents.send('ada:state-change', conversation.state());
  });
  ipcMain.handle('ada:display-settings', event => { guard(event); return local.read().display ?? defaultDisplay; });
  ipcMain.handle('ada:display-adjustment', (event, active: unknown, reducedMotion = false) => {
    guard(event);
    if (typeof active !== 'boolean' || typeof reducedMotion !== 'boolean') throw new Error('Invalid window adjustment.');
    presentation.adjustWindowSize(active, reducedMotion);
  });
  ipcMain.handle('ada:display-settings-save', async (event, value: unknown, reducedMotion = false) => {
    guard(event);
    if (typeof reducedMotion !== 'boolean') throw new Error('Invalid motion preference.');
    const preferences = parseDisplayPreferences(value), previous = local.read().display ?? defaultDisplay;
    await local.change(state => ({ ...state, display: preferences }));
    view.webContents.setZoomFactor(preferences.interfaceScale / 100);
    navigation.setScale(preferences.interfaceScale / 100);
    if (previous.windowSize !== preferences.windowSize || previous.fitToContent !== preferences.fitToContent) presentation.configureDisplay(reducedMotion);
    view.webContents.send('ada:state-change', conversation.state());
    return preferences;
  });
  ipcMain.handle('ada:auto-hide', async (event, value: boolean) => {
    guard(event);
    if (typeof value !== 'boolean') throw new Error('Invalid auto-hide setting.');
    await local.change(state => ({ ...state, autoHide: value }));
    view.webContents.send('ada:state-change', conversation.state());
  });
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleBlur = () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (!view.isDestroyed() && view.isVisible() && !view.isFocused() && !navigation.focused() && local.read().autoHide !== false && !local.read().keepOpen && !companion?.active()) void hide();
    }, 700);
  };
  view.on('blur', scheduleBlur);
  navigation.rail.on('blur', scheduleBlur);
  view.on('focus', () => clearTimeout(blurTimer));
  navigation.rail.on('focus', () => clearTimeout(blurTimer));
  await view.loadURL('ada://app/index.html');
  if (!process.argv.includes('--background')) show();
  if (process.argv.includes('--show-after-setup')) setTimeout(show, 700);
  conversation.start();
}
export async function restartDesktop() {
  if (quitting) return;
  await localState?.flush();
  await screenSharing?.stop();
  app.relaunch(); app.quit();
}
export let desktopReady: Promise<void> = Promise.resolve();
if (!ownsInstance) app.quit();
else {
  app.on('second-instance', (_event, commandLine) => {
    show();
    if (commandLine.includes('--show-after-setup')) setTimeout(show, 700);
  });
  app.on('activate', show);
  app.on('window-all-closed', () => { /* The tray owns desktop lifetime. */ });
  app.on('before-quit', event => {
    if (readyToQuit) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void (async () => {
      try {
        await localState?.flush();
        await screenSharing?.stop();
        await desktopPlugins?.close();
        await client?.dispose();
        updates?.close();
        globalShortcut.unregisterAll(); tray?.destroy();
        readyToQuit = true;
        app.quit();
      } catch {
        quitting = false; client?.start(); show();
        dialog.showErrorBox('Ada could not finish closing', 'Ada will stay open. Its latest input or a running local process has not finished saving or stopping. Try again after the current operation settles.');
      }
    })();
  });
  desktopReady = main();
}
