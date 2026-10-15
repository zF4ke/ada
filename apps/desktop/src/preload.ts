import type { NavigationState } from '../../../packages/protocol/src/navigation.ts';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { DesktopBridge, DesktopState } from '../../../packages/protocol/src/index.ts';

async function invokeRequest<T>(channel: string, ...args: unknown[]): Promise<T> {
  try { return await ipcRenderer.invoke(channel, ...args) as T; }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Ada could not complete the request.';
    throw new Error(message.replace(/^Error invoking remote method 'ada:[^']+': (?:Error: )?/, ''));
  }
}

const bridge: DesktopBridge = {
  devices: () => ipcRenderer.invoke('ada:devices'),
  deviceCommand: command => ipcRenderer.invoke('ada:device-command', command),
  management: () => ipcRenderer.invoke('ada:management'),
  configureManagement: settings => ipcRenderer.invoke('ada:management-configure', settings),
  openServerManager: () => ipcRenderer.invoke('ada:server-manager'),
  revealData: () => ipcRenderer.invoke('ada:reveal-data'),
  minimize: () => ipcRenderer.invoke('ada:minimize'),
  serverPower: running => ipcRenderer.invoke('ada:server-power', running),
  transferHome: action => ipcRenderer.invoke('ada:home-transfer', action),
  screenSources: () => ipcRenderer.invoke('ada:screen-sources'),
  selectScreen: id => ipcRenderer.invoke('ada:screen-select', id),
  screenReady: id => ipcRenderer.invoke('ada:screen-ready', id),
  stopScreen: id => ipcRenderer.invoke('ada:screen-stop', id),
  captureScreenFrame: request => ipcRenderer.invoke('ada:screen-capture', request),
  sendScreenFrame: frame => ipcRenderer.invoke('ada:screen-frame', frame),
  onScreenFrame: listener => {
    const receive = (_event: Electron.IpcRendererEvent, request: import('../../../packages/protocol/src/screen-sharing.ts').FrameRequest) => listener(request);
    ipcRenderer.on('ada:screen-frame-request', receive); return () => ipcRenderer.removeListener('ada:screen-frame-request', receive);
  },
  onScreenEnded: listener => {
    const receive = (_event: Electron.IpcRendererEvent, id?: string) => listener(id);
    ipcRenderer.on('ada:screen-ended', receive); return () => ipcRenderer.removeListener('ada:screen-ended', receive);
  },
  externalProjects: () => ipcRenderer.invoke('ada:external-projects'),
  externalProjectAction: action => invokeRequest('ada:external-project-action', action),
  toolkit: () => ipcRenderer.invoke('ada:toolkit'),
  pinApplication: id => ipcRenderer.invoke('ada:pin-app', id),
  openArtifact: (taskId, path) => ipcRenderer.invoke('ada:open-artifact', taskId, path),
  readDeliveredFile: (taskId, path) => ipcRenderer.invoke('ada:read-delivered-file', taskId, path),
  toolkitView: (application, release) => ipcRenderer.invoke('ada:toolkit-view', application, release),
  closeToolkitView: url => ipcRenderer.invoke('ada:toolkit-view-close', url),
  runToolkit: command => ipcRenderer.invoke('ada:toolkit-action', command),
  previewDeletion: roots => ipcRenderer.invoke('ada:deletion-preview', roots),
  eraseKnowledge: request => ipcRenderer.invoke('ada:deletion-erase', request),
  checkpoints: () => ipcRenderer.invoke('ada:checkpoints'),
  runtimeState: () => ipcRenderer.invoke('ada:runtime-state'),
  restoreRuntime: (id, expected, engine) => ipcRenderer.invoke('ada:runtime-restore', id, expected, engine),
  createCheckpoint: id => ipcRenderer.invoke('ada:checkpoint-create', id),
  pinCheckpoint: (id, pinned) => ipcRenderer.invoke('ada:checkpoint-pin', id, pinned),
  removeCheckpoint: id => ipcRenderer.invoke('ada:checkpoint-remove', id),
  previewRestore: checkpointId => ipcRenderer.invoke('ada:restore-preview', checkpointId),
  restoreMemory: (id, checkpointId) => ipcRenderer.invoke('ada:restore-memory', id, checkpointId),
  previewModelRestore: checkpointId => ipcRenderer.invoke('ada:restore-models-preview', checkpointId),
  restoreModels: (checkpointId, expected) => ipcRenderer.invoke('ada:restore-models', checkpointId, expected),
  navigation: () => ipcRenderer.invoke('ada:navigation-state'),
  navigate: destination => ipcRenderer.invoke('ada:navigate', destination),
  onNavigation: listener => {
    const receive = (_event: Electron.IpcRendererEvent, state: NavigationState) => listener(state);
    ipcRenderer.on('ada:navigation-change', receive);
    return () => ipcRenderer.removeListener('ada:navigation-change', receive);
  },
  state: () => ipcRenderer.invoke('ada:state'),
  saveDraft: content => ipcRenderer.invoke('ada:draft', content),
  submit: (content, targetTaskId, attachments) => ipcRenderer.invoke('ada:submit', content, targetTaskId, attachments),
  attach: input => ipcRenderer.invoke('ada:attach', input),
  saveAttachments: attachments => ipcRenderer.invoke('ada:attachments', attachments),
  attachmentPreview: attachment => ipcRenderer.invoke('ada:attachment-preview', attachment),
  pasteFiles: () => ipcRenderer.invoke('ada:paste-files'),
  targetTask: id => ipcRenderer.invoke('ada:target-task', id),
  retryInput: id => ipcRenderer.invoke('ada:retry-input', id),
  stopInput: id => ipcRenderer.invoke('ada:stop-input', id),
  conversationContext: () => ipcRenderer.invoke('ada:conversation-context'),
  conversationProgress: () => ipcRenderer.invoke('ada:conversation-progress'),
  dismissedConversation: before => ipcRenderer.invoke('ada:dismissed-conversation', before),
  inspectInput: id => ipcRenderer.invoke('ada:inspect-input', id),
  knowledgeNeighborhood: (id, revision, after) => ipcRenderer.invoke('ada:knowledge-neighborhood', id, revision, after),
  knowledgeGraphSearch: (query, kind, after) => ipcRenderer.invoke('ada:knowledge-graph-search', query, kind, after),
  knowledgeAbility: (id, after) => ipcRenderer.invoke('ada:knowledge-ability', id, after),
  knowledgeHistory: (id, before) => ipcRenderer.invoke('ada:knowledge-history', id, before),
  knowledgeProcessing: id => ipcRenderer.invoke('ada:knowledge-processing', id),
  memoryReviews: before => ipcRenderer.invoke('ada:memory-reviews', before),
  configureMemoryReviews: enabled => ipcRenderer.invoke('ada:memory-review-configure', enabled),
  schedules: (before, includeFinished) => ipcRenderer.invoke('ada:schedules', before, includeFinished),
  controlSchedule: command => ipcRenderer.invoke('ada:schedule-control', command),
  acknowledgeReminder: id => ipcRenderer.invoke('ada:reminder-acknowledge', id),
  pendingReminders: after => ipcRenderer.invoke('ada:pending-reminders', after),
  memoryInsights: after => ipcRenderer.invoke('ada:memory-insights', after),
  dismissMemoryInsight: id => ipcRenderer.invoke('ada:memory-insight-dismiss', id),
  knowledgeRecord: (id, revision) => ipcRenderer.invoke('ada:knowledge-record', id, revision),
  revealKnowledgeAsset: (id, revision) => ipcRenderer.invoke('ada:reveal-knowledge-asset', id, revision),
  browseKnowledge: (query, kind, after) => ipcRenderer.invoke('ada:knowledge-browse', query, kind, after),
  sourceImports: after => ipcRenderer.invoke('ada:source-imports', after),
  taskContext: id => ipcRenderer.invoke('ada:task-context', id),
  taskProgress: id => ipcRenderer.invoke('ada:task-progress', id),
  taskThread: (id, before, watch) => ipcRenderer.invoke('ada:task-thread', id, before, watch),
  taskThreadEvidence: (id, operation, query) => ipcRenderer.invoke('ada:task-thread-evidence', id, operation, query),
  expandTaskThread: (expanded, reducedMotion) => ipcRenderer.invoke('ada:task-thread-expand', expanded, reducedMotion),
  indexStatus: () => ipcRenderer.invoke('ada:index-status'),
  retryIndex: () => ipcRenderer.invoke('ada:index-retry'),
  dismissInput: id => ipcRenderer.invoke('ada:dismiss-input', id),
  dismissTask: id => ipcRenderer.invoke('ada:dismiss-task', id),
  restoreTask: id => ipcRenderer.invoke('ada:restore-task', id),
  dismissAllInputs: insightIds => ipcRenderer.invoke('ada:dismiss-all-inputs', insightIds),
  restoreInput: id => ipcRenderer.invoke('ada:restore-input', id),
  setShortcut: accelerator => ipcRenderer.invoke('ada:set-shortcut', accelerator),
  setKeepOpen: value => ipcRenderer.invoke('ada:keep-open', value),
  setAutoHide: value => ipcRenderer.invoke('ada:auto-hide', value),
  openExternalLink: url => ipcRenderer.invoke('ada:open-external-link', url),
  alertSettings: () => ipcRenderer.invoke('ada:alert-settings'),
  setAlertSettings: value => ipcRenderer.invoke('ada:alert-settings-save', value),
  onAlertSound: listener => { const receive = (_event: Electron.IpcRendererEvent, value: { sound: import('../../../packages/protocol/src/desktop-alerts.ts').AlertSound; volume: number }) => listener(value); ipcRenderer.on('ada:alert-sound', receive); return () => ipcRenderer.removeListener('ada:alert-sound', receive); },
  filePath: file => webUtils.getPathForFile(file),
  retry: () => ipcRenderer.invoke('ada:retry'),
  hide: () => ipcRenderer.invoke('ada:hide'),
  fitContent: (height, reducedMotion, contentRevision) => ipcRenderer.invoke('ada:fit', height, reducedMotion, contentRevision),
  costs: dayStart => ipcRenderer.invoke('ada:costs', dayStart),
  accountingHistory: (id, before) => ipcRenderer.invoke('ada:accounting-history', id, before),
  models: refresh => ipcRenderer.invoke('ada:models', refresh),
  configureModels: configuration => ipcRenderer.invoke('ada:model-configure', configuration),
  localModels: baseUrl => ipcRenderer.invoke('ada:local-models', baseUrl),
  connectOpenRouter: key => ipcRenderer.invoke('ada:model-key', key),
  connectZen: (key, policy) => ipcRenderer.invoke('ada:zen-key', { key, policy }),
  webSearch: key => ipcRenderer.invoke('ada:web-search', key),
  googleCalendar: input => ipcRenderer.invoke('ada:google-calendar', input),
  mediaConnection: input => invokeRequest('ada:media-connection', input),
  recentThreads: (provider, cursor, options) => invokeRequest('ada:recent-threads', provider, cursor, options),
  searchThreads: input => invokeRequest('ada:search-threads', input),
  previewThread: input => invokeRequest('ada:preview-thread', input),
  importThread: input => invokeRequest('ada:import-thread', input),
  olderConversation: () => ipcRenderer.invoke('ada:conversation-older'),
  latestConversation: () => ipcRenderer.invoke('ada:conversation-latest'),
  reviewZenCharge: () => ipcRenderer.invoke('ada:zen-review-charge'),
  testModel: id => ipcRenderer.invoke('ada:model-test', id),
  modelAttempt: id => ipcRenderer.invoke('ada:model-attempt', id),
  cancelModel: id => ipcRenderer.invoke('ada:model-cancel', id),
  answerTask: (id, revision, questionId, answer) => ipcRenderer.invoke('ada:task-answer', id, revision, questionId, answer),
  controlTask: (id, revision, kind) => ipcRenderer.invoke('ada:task-control', id, revision, kind),
  showTaskBrowser: id => ipcRenderer.invoke('ada:task-browser', id),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, state: DesktopState) => listener(state);
    ipcRenderer.on('ada:state-change', receive);
    return () => ipcRenderer.removeListener('ada:state-change', receive);
  },
};
contextBridge.exposeInMainWorld('ada', bridge);
