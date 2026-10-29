import type { Destination, NavigationState } from './navigation.ts';
import { parseAttachments, type Attachment, type AttachmentInput } from './attachments.ts';
import type { CostSummary } from './costs.ts';
export const protocolVersion = 1;
import type { LocalModelDiscovery, ModelAttempt, ModelConfiguration, ModelState } from './models.ts';
import type { Task, TaskAction } from './work.ts';
import type { Handling, HandlingEvent } from './interpretation.ts';
import type { InputKnowledge, KnowledgeNeighborhood } from './knowledge.ts';
import type { IndexState } from './retrieval.ts';
import type { Checkpoint, CheckpointEntry, RestoreResult } from './recovery.ts';
import type { DeletionPreview, DeletionRequest, DeletionResult } from './deletion.ts';
import type { ToolkitApplication, ToolkitCommand } from './toolkit.ts';
export const maxTextLength = 64_000;

export type InputCommand = {
  version: 1;
  commandId: string;
  conversationId: 'main';
  content: string;
  targetTaskId?: string;
  attachments?: Attachment[];
};
export type Receipt = {
  commandId: string;
  sequence: number;
  receivedAt: string;
  handling: 'pending';
};
export type InputAcceptedEvent = Receipt & { kind: 'input.accepted'; content: string; attachments?: Attachment[]; deleted?: true };
export type ConversationEvent = InputAcceptedEvent | HandlingEvent | { sequence: number; kind: 'task.changed'; task: Task };
export type Snapshot = { version: 1; sequence: number; messages: InputAcceptedEvent[]; tasks?: Task[]; handling?: Handling[]; deletedInputs?: string[]; history?: { olderCursor: number | null; pageSize: number; awayFromLatest?: boolean } };
export type ConversationPageRequest = { limit: number; before?: number; excluded?: string[]; included?: string[]; query?: string; preserveActive?: boolean };
export type RuntimeInfo = { node: string; sqlite: string; vector: string; foreignKeys: boolean; journal: string };
export type Connection = { version: 1; port: number; token: string; instanceId: string; pid: number; host?: string; startupAttemptId?: string };
export type PendingInput = { command: InputCommand; error?: string };
export type LocalState = { version: 1; draft: string; draftAttachments?: Attachment[]; draftTargetId?: string; outbox: PendingInput[]; dismissed?: string[]; dismissedTasks?: string[]; dismissedTaskAnswers?: string[]; reminderNotices?: Record<string, string[]>; reminderDelivery?: Record<string, import('./schedules.ts').ReminderNotice[]>; reminderDeliveryCursors?: Record<string, number>; insightClientId?: string; shortcut?: string; navigationShortcuts?: import('./navigation.ts').NavigationShortcuts; keepOpen?: boolean; autoHide?: boolean; openExpanded?: boolean; onboarded?: boolean; display?: import('./display.ts').DisplayPreferences; alertPreferences?: import('./desktop-alerts.ts').AlertPreferences; alertLedger?: Record<string, import('./desktop-alerts.ts').AlertLedger>; controls?: { command: TaskAction; error?: string }[]; toolkit?: { command: ToolkitCommand; error?: string }[] };
export type DesktopState = {
  connection: 'connecting' | 'connected' | 'disconnected';
  connectionEpoch?: number;
  snapshot: Snapshot;
  local: LocalState;
  error?: string;
};
export type DesktopBridge = {
  updates(): Promise<import('./updates.ts').UpdateState>;
  checkUpdates(): Promise<import('./updates.ts').UpdateState>;
  configureUpdates(settings: import('./updates.ts').UpdateSettings): Promise<import('./updates.ts').UpdateState>;
  downloadAdaUpdate(): Promise<import('./updates.ts').UpdateState>;
  cancelAdaUpdate(): Promise<void>;
  cancelUpdate(id?: string): Promise<void>;
  openAdaUpdate(): Promise<void>;
  preparePluginUpdate(id: string): Promise<import('./updates.ts').PluginUpdateReview>;
  applyPluginUpdate(id: string): Promise<import('./updates.ts').UpdateState>;
  preparePluginUpdates(ids: string[]): Promise<import('./updates.ts').PluginUpdateBatchReview>;
  applyPluginUpdates(id: string): Promise<import('./updates.ts').UpdateState>;
  onUpdates(listener: (state: import('./updates.ts').UpdateState) => void): () => void;
  plugins(host?: 'server' | 'desktop'): Promise<import('./plugins.ts').PluginLibraryState>;
  pluginCommand(command: import('./plugins.ts').PluginManagementCommand, host?: 'server' | 'desktop', expectedHostId?: string): Promise<unknown>;
  pluginCatalog(url: string, host?: 'server' | 'desktop'): Promise<import('./plugins.ts').PluginCatalog>;
  pluginAsset(reference: import('./plugins.ts').PluginRef, path: string, host: 'server' | 'desktop', expectedHostId: string): Promise<string>;
  pluginView(binding: import('./plugins.ts').PluginBinding, viewId: string, host: 'server' | 'desktop', expectedHostId: string): Promise<{ url: string; title: string; actions: string[] }>;
  closePluginView(url: string): Promise<void>;
  choosePluginSource(kind: 'local' | 'archive', host?: 'server' | 'desktop'): Promise<import('./plugins.ts').PluginInstallSource | null>;
  reviewPluginChange(host: 'server' | 'desktop', pendingId: string, generation: number): Promise<void>;
  openPluginLink(binding: import('./plugins.ts').PluginBinding, url: string, host?: 'server' | 'desktop', expectedHostId?: string): Promise<void>;
  theme(): Promise<import('./theme.ts').ThemeState>;
  setTheme(selection: import('./theme.ts').ThemeSelection | null): Promise<import('./theme.ts').ThemeState>;
  shortcut(action: import('./navigation.ts').ShortcutAction): Promise<void>;
  onShortcutAction(listener: (action: import('./navigation.ts').ShortcutAction) => void): () => void;
  onWindowSizing(listener: (active: boolean) => void): () => void;
  devices(): Promise<import('./devices.ts').DevicesState>;
  deviceCommand(command: import('./devices.ts').DevicesCommand): Promise<import('./devices.ts').DevicesState | { code: string }>;
  management(): Promise<import('./devices.ts').ManagementState>;
  configureManagement(settings: import('./devices.ts').ManagementSettings): Promise<void>;
  openServerManager(): Promise<void>;
  revealData(): Promise<void>;
  minimize(): Promise<void>;
  serverPower(running: boolean): Promise<void>;
  transferHome(action: import('./devices.ts').HomeTransferAction, password?: string): Promise<import('./devices.ts').HomeTransferResult | null>;
  screenSources(): Promise<import('./screen-sharing.ts').ScreenSource[]>;
  selectScreen(id: string): Promise<import('./screen-sharing.ts').ScreenShare>;
  screenReady(id: string): Promise<void>;
  stopScreen(id: string): Promise<void>;
  captureScreenFrame(request: import('./screen-sharing.ts').FrameRequest): Promise<import('./screen-sharing.ts').ScreenFrame>;
  sendScreenFrame(frame: import('./screen-sharing.ts').SharedFrame | { shareId: string; requestId: string; unavailable: true }): Promise<void>;
  onScreenFrame(listener: (request: import('./screen-sharing.ts').FrameRequest) => void): () => void;
  onScreenEnded(listener: (id?: string) => void): () => void;
  externalProjects(): Promise<import('./external-projects.ts').ExternalProject[]>;
  externalProjectAction(action: import('./external-projects.ts').ExternalProjectAction): Promise<import('./external-projects.ts').ExternalProjectResult>;
  toolkit(): Promise<ToolkitApplication[]>;
  pinApplication(id: string): Promise<void>;
  openArtifact(taskId: string, path: string): Promise<void>;
  readDeliveredFile(taskId: string, path: string): Promise<import('./artifacts.ts').DeliveredArtifact>;
  toolkitView(application: string, release: string): Promise<string>;
  closeToolkitView(url: string): Promise<void>;
  runToolkit(command: ToolkitCommand): Promise<void>;
  previewDeletion(roots: string[]): Promise<DeletionPreview>;
  eraseKnowledge(request: DeletionRequest): Promise<DeletionResult>;
  checkpoints(): Promise<CheckpointEntry[]>;
  runtimeState(): Promise<import('./self-change.ts').RuntimeRecoveryState>;
  restoreRuntime(id: string, expected: import('./self-change.ts').ReleaseReference | null, engine?: boolean, target?: import('./self-change.ts').ReleaseReference | null): Promise<void>;
  createCheckpoint(id: string): Promise<Checkpoint>;
  pinCheckpoint(id: string, pinned: boolean): Promise<void>;
  removeCheckpoint(id: string): Promise<void>;
  previewRestore(checkpointId: string): Promise<Omit<RestoreResult, 'id' | 'checkpointId'>>;
  restoreMemory(id: string, checkpointId: string): Promise<RestoreResult>;
  previewModelRestore(checkpointId: string): Promise<{ configuration: ModelConfiguration; expected: string }>;
  restoreModels(checkpointId: string, expected: string): Promise<ModelState>;
  navigation(): Promise<NavigationState>;
  navigate(destination: Destination): Promise<void>;
  onNavigation(listener: (state: NavigationState) => void): () => void;
  state(): Promise<DesktopState>;
  saveDraft(content: string): Promise<void>;
  submit(content: string, targetTaskId?: string, attachments?: Attachment[]): Promise<void>;
  attach(input: AttachmentInput): Promise<Attachment>;
  saveAttachments(attachments: Attachment[]): Promise<void>;
  attachmentPreview(attachment: Attachment): Promise<string | null>;
  pasteFiles(): Promise<Attachment[]>;
  targetTask(id?: string): Promise<void>;
  retryInput(id: string): Promise<void>;
  stopInput(id: string): Promise<void>;
  conversationContext(): Promise<import('./conversation-context.ts').ConversationContext>;
  conversationProgress(): Promise<import('./conversation-progress.ts').ConversationProgress[]>;
  dismissedConversation(before?: number, query?: string): Promise<Snapshot>;
  inspectInput(id: string): Promise<InputKnowledge>;
  knowledgeNeighborhood(id: string, revision?: string, after?: number): Promise<KnowledgeNeighborhood>;
  knowledgeGraphSearch(query: string, kind?: string, after?: number): Promise<import('./knowledge.ts').KnowledgeGraphPage>;
  knowledgeAbility(id: string, after?: number): Promise<import('./knowledge.ts').KnowledgeAbility>;
  knowledgeHistory(id: string, before?: number): Promise<import('./knowledge.ts').KnowledgeHistory>;
  knowledgeProcessing(id: string): Promise<import('./knowledge.ts').KnowledgeProcessing>;
  recallReceipts(scope: import('./retrieval.ts').RecallScope, before?: number): Promise<import('./retrieval.ts').RecallReceiptPage>;
  recallReceipt(id: string): Promise<import('./retrieval.ts').RecallReceipt | null>;
  memoryInsights(after?: number): Promise<import('./memory-insights.ts').MemoryInsightPage>;
  dismissMemoryInsight(id: string): Promise<void>;
  memoryReviews(before?: number): Promise<import('./memory-reviews.ts').MemoryReviews>;
  configureMemoryReviews(configuration: boolean | import('./memory-reviews.ts').MemoryReviewConfiguration): Promise<import('./memory-reviews.ts').MemoryReviews>;
  schedules(before?: number, includeFinished?: boolean): Promise<import('./schedules.ts').SchedulePage>;
  controlSchedule(command: import('./schedules.ts').ScheduleControl): Promise<import('./schedules.ts').Schedule>;
  acknowledgeReminder(id: string): Promise<import('./schedules.ts').ScheduleOccurrence[]>;
  pendingReminders(after?: number): Promise<import('./schedules.ts').ReminderPage>;
  recentReminders(before?: number): Promise<import('./schedules.ts').ReminderPage>;
  onLatestMessages(listener: () => void): () => void;
  knowledgeRecord(id: string, revision?: string): Promise<import('./knowledge.ts').KnowledgeRevision>;
  revealKnowledgeAsset(id: string, revision: string): Promise<void>;
  browseKnowledge(query: string, kind?: string, after?: number): Promise<{ records: import('./knowledge.ts').KnowledgeSummary[]; nextCursor: number | null }>;
  sourceImports(after?: number): Promise<import('./imports.ts').SourceImports>;
  dataSecurity(input?: import('./data-security.ts').DataSecurityCommand): Promise<import('./data-security.ts').DataSecurityState>;
  personalSource(input?: import('./personal-source.ts').PersonalSourceCommand): Promise<import('./personal-source.ts').PersonalSourceState>;
  prepareSourceUpdate(): Promise<void>;
  taskContext(id: string): Promise<import('./activation.ts').KnowledgeActivation | null>;
  taskProgress(id: string): Promise<import('./work.ts').TaskProgress>;
  taskThread(id: string, before?: number, watch?: string[]): Promise<import('./task-thread.ts').TaskThreadPage>;
  taskThreadEvidence(id: string, attempt: string, query?: import('./task-thread.ts').TaskThreadEvidenceQuery): Promise<import('./task-thread.ts').TaskThreadEvidence>;
  expandTaskThread(expanded: boolean, reducedMotion?: boolean): Promise<void>;
  indexStatus(): Promise<IndexState | null>;
  retryIndex(): Promise<void>;
  dismissInput(id: string): Promise<void>;
  dismissTaskAnswer(id: string): Promise<void>;
  restoreTaskAnswer(id: string): Promise<void>;
  dismissTask(id: string): Promise<void>;
  dismissAllTasks(): Promise<void>;
  dismissAllInputs(insightIds?: string[]): Promise<void>;
  restoreInput(id: string): Promise<void>;
  restoreTask(id: string): Promise<void>;
  setShortcut(accelerator: string): Promise<void>;
  setNavigationShortcuts(shortcuts: import('./navigation.ts').NavigationShortcuts): Promise<void>;
  setKeepOpen(value: boolean): Promise<void>;
  displaySettings(): Promise<import('./display.ts').DisplayPreferences>;
  setDisplaySettings(value: import('./display.ts').DisplayPreferences, reducedMotion?: boolean): Promise<import('./display.ts').DisplayPreferences>;
  adjustWindowSize(active: boolean, reducedMotion?: boolean): Promise<void>;
  setAutoHide(value: boolean): Promise<void>;
  setOpenExpanded(value: boolean): Promise<void>;
  setOnboarded(value: boolean): Promise<void>;
  windowExpanded(): Promise<boolean>;
  onWindowExpanded(listener: (expanded: boolean) => void): () => void;
  openExternalLink(url: string): Promise<void>;
  alertSettings(): Promise<import('./desktop-alerts.ts').AlertPreferences>;
  setAlertSettings(value: import('./desktop-alerts.ts').AlertPreferences): Promise<import('./desktop-alerts.ts').AlertPreferences>;
  onAlertSound(listener: (value: { sound: import('./desktop-alerts.ts').AlertTone; volume: number }) => void): () => void;
  filePath(file: File): string;
  retry(): Promise<void>;
  hide(): Promise<void>;
  fitContent(height: number, reducedMotion: boolean, contentRevision?: string): Promise<void>;
  costs(dayStart: string): Promise<CostSummary>;
  accountingHistory(id: string, before?: number): Promise<import('./costs.ts').AccountingHistory>;
  models(refresh?: boolean): Promise<ModelState>;
  refreshEmbeddingMetadata(): Promise<import('./models.ts').ModelMetadata>;
  localModels(baseUrl: string): Promise<LocalModelDiscovery>;
  configureModels(configuration: ModelConfiguration, expectedRevision?: string): Promise<ModelState | { configurationConflict: true }>;
  connectOpenRouter(key: string): Promise<ModelState>;
  connectZen(key: string, policy?: string): Promise<ModelState>;
  webSearch(key?: string): Promise<import('./web-search.ts').WebSearchState>;
  intelligence(key?: string): Promise<import('./intelligence.ts').IntelligenceState>;
  mediaConnection(input?: import('./media.ts').MediaSettingsInput): Promise<import('./media.ts').MediaState>;
  recentThreads(provider: import('./thread-history.ts').ThreadHistoryProvider, cursor?: string, options?: import('./thread-history.ts').ThreadHistoryListOptions): Promise<import('./thread-history.ts').ThreadHistoryPreview>;
  searchThreads(input: import('./thread-history.ts').ThreadHistorySearchRequest): Promise<import('./thread-history.ts').ThreadHistorySearch>;
  previewThread(input: import('./thread-history.ts').ThreadHistoryRequest): Promise<import('./thread-history.ts').ThreadHistoryPage>;
  importThread(input: import('./thread-history.ts').ThreadHistoryRequest): Promise<import('./thread-history.ts').ThreadHistoryImport>;
  olderConversation(): Promise<void>;
  latestConversation(): Promise<void>;
  reviewZenCharge(): Promise<ModelState>;
  testModel(id: string): Promise<ModelAttempt>;
  modelAttempt(id: string): Promise<ModelAttempt | null>;
  cancelModel(id: string): Promise<void>;
  answerTask(id: string, revision: number, questionId: string, answer: import('./questions.ts').OwnerAnswer): Promise<void>;
  controlTask(id: string, revision: number, kind: 'stop' | 'pause' | 'resume'): Promise<void>;
  showTaskBrowser(id: string): Promise<void>;
  subscribe(listener: (state: DesktopState) => void): () => void;
};

export class CommandError extends Error {
  constructor(public readonly code: 'invalid_input' | 'conflict' | 'resource_conflict' | 'context_stale', message: string) { super(message); }
}

export function parseInput(value: unknown): InputCommand {
  if (!value || typeof value !== 'object') throw new CommandError('invalid_input', 'Expected an input command.');
  const input = value as Record<string, unknown>;
  if (input.version !== protocolVersion || input.conversationId !== 'main' ||
      typeof input.commandId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.commandId) ||
      typeof input.content !== 'string' || !input.content.trim() || input.content.length > maxTextLength ||
      input.targetTaskId !== undefined && (typeof input.targetTaskId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.targetTaskId)) ||
      Object.keys(input).some(key => !['version', 'conversationId', 'commandId', 'content', 'targetTaskId', 'attachments'].includes(key))) {
    throw new CommandError('invalid_input', 'The input is empty, too long, or has an invalid identity.');
  }
  let attachments: Attachment[] | undefined;
  try { if (input.attachments !== undefined) attachments = parseAttachments(input.attachments); }
  catch { throw new CommandError('invalid_input', 'Invalid attachments.'); }
  return { version: 1, conversationId: 'main', commandId: input.commandId, content: input.content, ...(input.targetTaskId ? { targetTaskId: input.targetTaskId as string } : {}), ...(attachments?.length ? { attachments } : {}) };
}

export function mergeEvent(snapshot: Snapshot, event: ConversationEvent): Snapshot {
  const deletedId = event.kind === 'input.accepted' && event.deleted ? event.commandId : event.kind === 'input.handled' && event.handling.deleted ? event.handling.commandId : undefined;
  if (deletedId) return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence),
    deletedInputs: [...new Set([...(snapshot.deletedInputs ?? []), deletedId])], messages: snapshot.messages.filter(message => message.commandId !== deletedId),
    handling: snapshot.handling?.filter(handling => handling.commandId !== deletedId) };
  if (event.kind !== 'task.changed' && snapshot.deletedInputs?.includes(event.kind === 'input.accepted' ? event.commandId : event.handling.commandId)) return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence) };
  if (event.kind === 'input.handled') {
    if (snapshot.history && !snapshot.messages.some(message => message.commandId === event.handling.commandId)) return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence) };
    const handling = snapshot.handling ?? [], prior = handling.find(item => item.commandId === event.handling.commandId);
    return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence),
      handling: prior && prior.revision >= event.handling.revision ? handling : [...handling.filter(item => item.commandId !== event.handling.commandId), event.handling] };
  }
  if (event.kind === 'task.changed') {
    const tasks = snapshot.tasks ?? [], prior = tasks.find(task => task.id === event.task.id);
    return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence),
      tasks: prior && prior.revision >= event.task.revision ? tasks : [...tasks.filter(task => task.id !== event.task.id), event.task].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
  }
  if (snapshot.messages.some(message => message.commandId === event.commandId)) return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence) };
  if (snapshot.history?.awayFromLatest && event.sequence > (snapshot.messages.at(-1)?.sequence ?? 0)) return { ...snapshot, sequence: Math.max(snapshot.sequence, event.sequence) };
  const messages = [...snapshot.messages, event].sort((left, right) => left.sequence - right.sequence);
  const retained = snapshot.history ? messages.slice(-300) : messages;
  return {
    ...snapshot,
    version: 1,
    sequence: Math.max(snapshot.sequence, event.sequence),
    messages: retained,
    ...(snapshot.history && messages.length > retained.length ? { history: { ...snapshot.history, olderCursor: retained[0]!.sequence }, handling: snapshot.handling?.filter(item => retained.some(message => message.commandId === item.commandId)) } : {}),
  };
}

export function mergeConversationPage(current: Snapshot, page: Snapshot): Snapshot {
  const erased = new Set(current.deletedInputs ?? []), messages = new Map(current.messages.map(message => [message.commandId, message]));
  for (const message of page.messages) if (!erased.has(message.commandId) && !message.deleted && !messages.has(message.commandId)) messages.set(message.commandId, message);
  const all = [...messages.values()].sort((a, b) => a.sequence - b.sequence), retained = all.slice(0, 300), ids = new Set(retained.map(message => message.commandId));
  const handling = new Map(current.handling?.filter(item => ids.has(item.commandId)).map(item => [item.commandId, item]));
  for (const item of page.handling ?? []) if (ids.has(item.commandId) && !item.deleted && (handling.get(item.commandId)?.revision ?? -1) < item.revision) handling.set(item.commandId, item);
  return { ...current, messages: retained, handling: [...handling.values()], history: page.history ? { ...page.history, awayFromLatest: true } : current.history };
}
