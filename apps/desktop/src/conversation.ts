import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mergeEvent, mergeConversationPage, type Connection, type ConversationEvent, type DesktopState, type Snapshot } from '../../../packages/protocol/src/index.ts';
import { LocalStateStore } from './local-state.ts';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readAttachment } from '../../../packages/protocol/src/attachment-files.ts';
import { parseTaskAction, parseTaskControl, type TaskControl } from '../../../packages/protocol/src/work.ts';
import type { InputKnowledge, KnowledgeNeighborhood } from '../../../packages/protocol/src/knowledge.ts';
import type { IndexState } from '../../../packages/protocol/src/retrieval.ts';
import { memoryInsightPageSize } from '../../../packages/protocol/src/memory-insights.ts';
import { conversationTaskAnswers, taskAnswerMatches } from '../../../packages/protocol/src/conversation-visibility.ts';
import { canDismissInput, canDismissTask, dismissalPolicy } from '../../../packages/protocol/src/dismissal.ts';

/** Owns connection/replay and outbox delivery. Renderer state is a projection. */
export class ConversationClient extends EventEmitter {
  private reviewTasks = new Set<string>();
  private reviewGeneration = 0;
  private snapshot: Snapshot = { version: 1, sequence: 0, messages: [] };
  private connectionState: DesktopState['connection'] = 'connecting';
  private connectionEpoch = 0;
  private connection?: Connection;
  private lifetime = new AbortController();
  private requestController?: AbortController;
  private retryWake?: AbortController;
  private sending = false;
  private delivery: Promise<void> = Promise.resolve();
  private sendAgain = false;
  private problem?: string;
  private hasConnected = false;
  private runner?: Promise<void>;
  private historyGeneration = 0;
  private historyHost?: string;
  private loadingHistory = false;
  private pageEvents = new Set<{ events: Map<string, ConversationEvent>; overflow: boolean }>();
  private reminderCapabilities?: { connection: Connection; current?: boolean; recent?: boolean };

  private observePageEvent(event: ConversationEvent) {
    if (event.kind !== 'input.accepted' && event.kind !== 'input.handled') return;
    const id = event.kind === 'input.accepted' ? event.commandId : event.handling.commandId;
    for (const capture of this.pageEvents) {
      const key = `${event.kind}:${id}`;
      if (!capture.events.has(key) && capture.events.size >= 1000) { capture.overflow = true; continue; }
      const previous = capture.events.get(key);
      if (!previous || previous.sequence < event.sequence) capture.events.set(key, event);
    }
  }

  constructor(readonly local: LocalStateStore, private readonly connect: (signal?: AbortSignal) => Promise<Connection>,
    private readonly reconnectDelay = (failures: number) => Math.min(30_000, 500 * 2 ** Math.min(failures, 6))) { super(); }
  state(): DesktopState { return { connection: this.connectionState, connectionEpoch: this.connectionEpoch, snapshot: this.snapshot, local: this.local.read(), error: this.problem }; }
  private async conversationPage(before?: number): Promise<Snapshot> {
    for (;;) {
      const capture = { events: new Map<string, ConversationEvent>(), overflow: false };
      this.pageEvents.add(capture);
      try {
        const response = await this.request('/v1/conversation/page', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 100, ...(before !== undefined ? { before } : {}), excluded: this.local.read().dismissed ?? [], preserveActive: true }) });
        if (!response.ok) throw new Error('Conversation history is unavailable.');
        let page = await response.json() as Snapshot;
        // Refetch rather than acknowledge a gap if unusually busy traffic fills the bounded buffer.
        if (capture.overflow) continue;
        for (const event of [...capture.events.values()].sort((a, b) => a.sequence - b.sequence)) {
          if (event.kind === 'input.accepted' && (before !== undefined || event.sequence <= page.sequence)) continue;
          // Replay updates without advancing the page's database cursor.
          page = { ...mergeEvent({ ...page, sequence: 0 }, event), sequence: page.sequence };
        }
        return page;
      } finally { this.pageEvents.delete(capture); }
    }
  }
  async olderConversation() {
    const before = this.snapshot.history?.olderCursor;
    if (!before || this.loadingHistory || !this.connection) return;
    this.loadingHistory = true;
    const connection = this.connection, generation = this.historyGeneration;
    try {
      const page = await this.conversationPage(before);
      if (connection === this.connection && generation === this.historyGeneration) { this.snapshot = mergeConversationPage(this.snapshot, page); this.publish(); }
    } finally { this.loadingHistory = false; }
  }
  async latestConversation() {
    const generation = ++this.historyGeneration, connection = this.connection;
    const page = await this.conversationPage();
    if (generation === this.historyGeneration && connection === this.connection) {
      // A page's cursor does not acknowledge events that arrived while it was loading.
      const current = this.snapshot, erased = new Set(current.deletedInputs ?? []);
      const all = [...page.messages.filter(message => !erased.has(message.commandId)), ...current.messages.filter(message => message.sequence > page.sequence && !page.messages.some(prior => prior.commandId === message.commandId))].sort((a, b) => a.sequence - b.sequence);
      const messages = all.slice(-300);
      const ids = new Set(messages.map(message => message.commandId)), handling = new Map(page.handling?.filter(item => ids.has(item.commandId)).map(item => [item.commandId, item]));
      for (const item of current.handling ?? []) if (ids.has(item.commandId) && (handling.get(item.commandId)?.revision ?? -1) < item.revision) handling.set(item.commandId, item);
      this.snapshot = { ...page, messages, handling: [...handling.values()], deletedInputs: current.deletedInputs, sequence: current.sequence, tasks: current.tasks,
        ...(all.length > messages.length && page.history ? { history: { ...page.history, olderCursor: messages[0]!.sequence } } : {}) }; this.publish();
    }
  }
  async screenRequest<T>(path: string, payload?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.request(`/v1/screen${path}`, { ...(payload === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      signal: signal ? AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(22000)]) : undefined });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message ?? body.error ?? 'Screen sharing is unavailable.');
    return body as T;
  }
  private publish() { this.emit('state', this.state()); }
  async submit(content: string, targetTaskId?: string, attachments?: import('../../../packages/protocol/src/attachments.ts').Attachment[]) {
    if (targetTaskId && !this.snapshot.tasks?.some(task => task.id === targetTaskId)) throw new Error('Unknown task.');
    await this.local.submit(content, targetTaskId, attachments);
    if (this.snapshot.history?.awayFromLatest) await this.latestConversation().catch(() => undefined);
    this.publish();
    this.deliverPending();
  }
  async targetTask(id?: string) {
    if (id !== undefined && !this.snapshot.tasks?.some(task => task.id === id)) throw new Error('Unknown task.');
    await this.local.change(state => ({ ...state, draftTargetId: id })); this.publish();
  }
  async retryInput(id: string) {
    const response = await this.request('/v1/input/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(id) });
    if (!response.ok) throw new Error('Could not retry this message.');
  }
  async stopInput(id: string) {
    const response = await this.request('/v1/input/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(id) });
    if (!response.ok) throw new Error('Could not stop this reply.');
  }
  async conversationContext(): Promise<import('../../../packages/protocol/src/conversation-context.ts').ConversationContext> {
    const connection = this.connection;
    const response = await this.request('/v1/conversation/context');
    if (!response.ok) throw new Error('Context usage is unavailable.');
    const value = await response.json();
    if (connection !== this.connection) throw new Error('The server changed while context usage was loading.');
    return value;
  }
  async conversationProgress(): Promise<import('../../../packages/protocol/src/conversation-progress.ts').ConversationProgress[]> {
    const connection = this.connection;
    const response = await this.request('/v1/conversation/progress');
    if (!response.ok) throw new Error('Reply progress is unavailable.');
    const value = await response.json();
    if (connection !== this.connection) throw new Error('The server changed while reply progress was loading.');
    return value;
  }
  async dismissedConversation(before?: number, query?: string): Promise<Snapshot> {
    const connection = this.connection;
    const response = await this.request('/v1/conversation/page', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: 20, included: this.local.read().dismissed ?? [], ...(before === undefined ? {} : { before }), ...(query ? { query } : {}) }) });
    if (!response.ok) throw new Error('Dismissed messages are unavailable.');
    const value = await response.json() as Snapshot;
    if (connection !== this.connection) throw new Error('The server changed while dismissed messages were loading.');
    const inputs = new Set(value.messages.map(message => message.commandId));
    const hiddenAnswers = new Set(this.local.read().dismissedTaskAnswers ?? []);
    // Older input pages omit tasks. Keep answer selection tied to each page's inputs.
    const tasks = value.tasks ?? this.snapshot.tasks ?? [];
    const answers = new Set(conversationTaskAnswers({ ...value, tasks }).filter(task => !task.sourceCommandId &&
      before === undefined && hiddenAnswers.has(task.id) && taskAnswerMatches(task, query ?? '')).map(task => task.id));
    const replies = new Set(value.handling?.filter(handling => inputs.has(handling.commandId)).flatMap(handling => handling.taskReplies?.map(reply => reply.taskId) ?? []));
    return { ...value, tasks: tasks.filter(task => task.sourceCommandId && inputs.has(task.sourceCommandId) || replies.has(task.id) || answers.has(task.id)) };
  }
  async inspectInput(id: string): Promise<InputKnowledge> {
    const response = await this.request(`/v1/knowledge/input?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error('The original source could not be loaded.');
    return await response.json() as InputKnowledge;
  }
  async deviceRequest(command?: import('../../../packages/protocol/src/devices.ts').DevicesCommand) {
    const response = await this.request('/v1/devices', command ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) } : {});
    const value = await response.json() as import('../../../packages/protocol/src/devices.ts').DevicesState | { code: string } | { error: string };
    if (!response.ok || 'error' in value && !('local' in value)) throw new Error('error' in value ? value.error : 'Could not update devices.');
    return value as import('../../../packages/protocol/src/devices.ts').DevicesState | { code: string };
  }
  async schedules(before?: number, includeFinished = false): Promise<import('../../../packages/protocol/src/schedules.ts').SchedulePage> {
    const connection = this.connection;
    const response = await this.request(`/v1/schedules?${new URLSearchParams({ includeFinished: String(includeFinished), ...(before !== undefined ? { before: String(before) } : {}) })}`);
    if (!response.ok) throw new Error('Schedules are unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/schedules.ts').SchedulePage;
    if (connection !== this.connection) throw new Error('The selected server changed while schedules were loading.');
    return value;
  }
  scheduleHost() { return this.connection?.host ? `remote/${createHash('sha256').update(this.connection.token).digest('hex')}` : 'local'; }
  private async insightClient() {
    if (!this.local.read().insightClientId) await this.local.change(state => ({ ...state, insightClientId: state.insightClientId ?? randomUUID() }));
    return this.local.read().insightClientId!;
  }
  async memoryInsights(after = 0, receipt: 'notified' | 'dismissed' = 'dismissed'): Promise<import('../../../packages/protocol/src/memory-insights.ts').MemoryInsightPage> {
    const clientId = await this.insightClient(), connection = this.connection;
    const response = await this.request(`/v1/knowledge/insights?${new URLSearchParams({ clientId, receipt, after: String(after) })}`);
    if (!response.ok) throw new Error('Memory insights are unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/memory-insights.ts').MemoryInsightPage;
    if (connection !== this.connection) throw new Error('The selected server changed while insights were loading.');
    return value;
  }
  async acknowledgeMemoryInsight(id: string, kind: 'notified' | 'dismissed' = 'dismissed') {
    const connection = this.connection, clientId = await this.insightClient();
    if (connection !== this.connection) throw new Error('The selected server changed. Check the original server for this insight.');
    const response = await this.request('/v1/knowledge/insights/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, id, kind }) });
    if (!response.ok) throw new Error('Could not acknowledge this insight.');
    if (connection !== this.connection) throw new Error('The selected server changed. Check the original server for this insight.');
  }
  async pendingReminders(after = 0): Promise<import('../../../packages/protocol/src/schedules.ts').ReminderPage> {
    const connection = this.connection, response = await this.request(`/v1/schedules/reminders?after=${after}`);
    if (!response.ok) throw new Error('Reminders are unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/schedules.ts').ReminderPage;
    if (connection !== this.connection) throw new Error('The selected server changed while reminders were loading.');
    return value;
  }
  async recentReminders(before?: number): Promise<import('../../../packages/protocol/src/schedules.ts').ReminderPage> {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new Error('Invalid reminder cursor.');
    const connection = this.connection;
    if (!connection) throw new Error('Not connected.');
    if (this.reminderCapabilities?.connection !== connection) this.reminderCapabilities = { connection };
    if (this.reminderCapabilities.recent !== false) {
      const response = await this.request(`/v1/schedules/reminders?order=recent${before === undefined ? '' : `&before=${before}`}`);
      if (!response.ok) throw new Error('Reminders are unavailable.');
      const value = await response.json() as import('../../../packages/protocol/src/schedules.ts').ReminderPage;
      if (connection !== this.connection) throw new Error('The selected server changed while reminders were loading.');
      this.reminderCapabilities.recent = value.order === 'recent';
      if (this.reminderCapabilities.recent) return value;
    }
    const items = await this.allPendingReminders();
    const end = Math.min(before ?? items.length, items.length), start = Math.max(0, end - 50);
    return { items: items.slice(start, end), nextCursor: start || null, order: 'recent' };
  }
  private async allPendingReminders(wanted?: ReadonlySet<string>): Promise<import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence[]> {
    const connection = this.connection, found = new Map<string, import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence>();
    let cursor = 0;
    for (;;) {
      const page = await this.pendingReminders(cursor);
      if (connection !== this.connection) throw new Error('The selected server changed while reminders were loading.');
      for (const item of page.items) if (!wanted || wanted.has(item.id)) found.set(item.id, item);
      if (page.nextCursor === null || wanted && found.size === wanted.size) return [...found.values()];
      if (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= cursor) throw new Error('The reminder page did not advance.');
      cursor = page.nextCursor;
    }
  }
  async reminderDeliveries(after = 0): Promise<import('../../../packages/protocol/src/schedules.ts').ReminderDeliveryPage> {
    const connection = this.connection, response = await this.request(`/v1/schedules/deliveries?after=${after}`);
    if (!response.ok) throw new Error('Reminder delivery is unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/schedules.ts').ReminderDeliveryPage;
    if (connection !== this.connection) throw new Error('The selected server changed while reminder delivery was loading.');
    return value;
  }
  async currentReminders(ids: string[]): Promise<import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence[]> {
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) throw new Error('Choose up to 100 reminder identities.');
    const connection = this.connection;
    if (!connection) throw new Error('Not connected.');
    if (this.reminderCapabilities?.connection !== connection) this.reminderCapabilities = { connection };
    if (this.reminderCapabilities.current !== false) {
      const response = await this.request(`/v1/schedules/deliveries?ids=${encodeURIComponent(JSON.stringify(ids))}`);
      if (!response.ok) throw new Error('Reminder delivery could not be checked.');
      const value = await response.json() as import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence[] | import('../../../packages/protocol/src/schedules.ts').ReminderDeliveryPage;
      if (connection !== this.connection) throw new Error('The selected server changed while reminder delivery was being checked.');
      this.reminderCapabilities.current = Array.isArray(value);
      if (Array.isArray(value)) return value;
    }
    return this.allPendingReminders(new Set(ids));
  }
  async controlSchedule(command: import('../../../packages/protocol/src/schedules.ts').ScheduleControl): Promise<import('../../../packages/protocol/src/schedules.ts').Schedule> {
    const connection = this.connection;
    const response = await this.request('/v1/schedules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: randomUUID(), command }) });
    const value = await response.json();
    if (!response.ok) throw new Error(value.message ?? value.error ?? 'Could not update this schedule.');
    if (connection !== this.connection) throw new Error('The selected server changed. Check the original server for this schedule update.');
    return value as import('../../../packages/protocol/src/schedules.ts').Schedule;
  }
  async acknowledgeReminder(id: string): Promise<import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence[]> {
    const connection = this.connection;
    const response = await this.request('/v1/schedules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acknowledge: id }) });
    if (!response.ok) throw new Error('Could not dismiss this reminder.');
    if (connection !== this.connection) throw new Error('The selected server changed. Check the original server for this reminder.');
    const host = this.scheduleHost();
    await this.local.change(state => ({ ...state, reminderDelivery: { ...state.reminderDelivery,
      [host]: (state.reminderDelivery?.[host] ?? []).filter(item => item.occurrence.id !== id) } }));
    return await response.json() as import('../../../packages/protocol/src/schedules.ts').ScheduleOccurrence[];
  }
  async indexStatus(): Promise<IndexState | null> {
    const response = await this.request('/v1/knowledge/index');
    if (!response.ok) throw new Error('Indexing progress is unavailable.');
    return await response.json() as IndexState | null;
  }
  async recallReceipts(scope: import('../../../packages/protocol/src/retrieval.ts').RecallScope, before?: number): Promise<import('../../../packages/protocol/src/retrieval.ts').RecallReceiptPage> {
    if (!scope || typeof scope !== 'object' || Array.isArray(scope) || Object.keys(scope).some(key => !['commandId', 'taskId', 'application'].includes(key)) ||
        ![scope.commandId, scope.taskId].some(value => typeof value === 'string' && value.length) || Object.values(scope).some(value => typeof value !== 'string' || !value || value.length > 256) ||
        before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new Error('Choose an answer to inspect.');
    const connection = this.connection;
    const response = await this.request(`/v1/knowledge/recall?${new URLSearchParams({ ...scope, limit: '20', ...(before !== undefined ? { before: String(before) } : {}) })}`);
    if (response.status === 404) throw new Error('Memory evidence is unavailable on this server version.');
    if (!response.ok) throw new Error('Could not load memory evidence.');
    const value = await response.json() as import('../../../packages/protocol/src/retrieval.ts').RecallReceiptPage;
    if (connection !== this.connection) throw new Error('The selected server changed while memory evidence was loading.');
    return value;
  }
  async recallReceipt(id: string): Promise<import('../../../packages/protocol/src/retrieval.ts').RecallReceipt | null> {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Choose a memory evidence receipt.');
    const connection = this.connection;
    const response = await this.request(`/v1/knowledge/recall?${new URLSearchParams({ id })}`);
    if (connection !== this.connection) throw new Error('The selected server changed while memory evidence was loading.');
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Could not load this memory evidence.');
    const value = await response.json() as import('../../../packages/protocol/src/retrieval.ts').RecallReceipt;
    if (connection !== this.connection) throw new Error('The selected server changed while memory evidence was loading.');
    return value;
  }
  async browseKnowledge(query: string, kind = '', after = 0) {
    const response = await this.request(`/v1/knowledge?${new URLSearchParams({ query, kind, after: String(after), summary: 'true' })}`);
    if (!response.ok) throw new Error('Could not load memory.');
    return response.json() as Promise<{ records: import('../../../packages/protocol/src/knowledge.ts').KnowledgeSummary[]; nextCursor: number | null }>;
  }
  async memoryReviews(before?: number, configuration?: boolean | import('../../../packages/protocol/src/memory-reviews.ts').MemoryReviewConfiguration) {
    const generation = ++this.reviewGeneration, connection = this.connection;
    const response = await this.request(`/v1/knowledge/reviews${before === undefined ? '' : `?before=${before}`}`, configuration === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(typeof configuration === 'boolean' ? { enabled: configuration } : configuration),
    });
    if (!response.ok) throw new Error('Memory review settings are unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/memory-reviews.ts').MemoryReviews;
    if (generation === this.reviewGeneration && connection === this.connection) this.reviewTasks = new Set(value.jobs.map(job => job.taskId));
    return value;
  }
  async knowledgeRecord(id: string, revision?: string) {
    const connection = this.connection;
    const response = await this.request(`/v1/knowledge/record?${new URLSearchParams({ id, ...(revision ? { revision } : {}) })}`);
    if (!response.ok) throw new Error('This memory record is unavailable.');
    const value = await response.json() as import('../../../packages/protocol/src/knowledge.ts').KnowledgeRevision;
    if (connection !== this.connection) throw new Error('The selected server changed while this source was loading.');
    return value;
  }
  async sourceImports(after = 0) {
    const response = await this.request(`/v1/knowledge/imports?after=${encodeURIComponent(after)}`);
    if (!response.ok) throw new Error('Could not load imports.');
    return response.json() as Promise<import('../../../packages/protocol/src/imports.ts').SourceImports>;
  }
  async taskContext(id: string) {
    const response = await this.request(`/v1/tasks/context?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error('Could not load task context.');
    return response.json() as Promise<import('../../../packages/protocol/src/activation.ts').KnowledgeActivation | null>;
  }
  async taskProgress(id: string) {
    const response = await this.request(`/v1/tasks/progress?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error('Could not load task progress.');
    return response.json() as Promise<import('../../../packages/protocol/src/work.ts').TaskProgress>;
  }
  async taskThread(id: string, before?: number, watch?: string[]) {
    const response = await this.request(`/v1/tasks/thread?${new URLSearchParams({ id, ...(before !== undefined ? { before: String(before) } : {}), ...(watch ? { watch: watch.join(',') } : {}) })}`);
    if (!response.ok) throw new Error('Could not load task thread.');
    return response.json() as Promise<import('../../../packages/protocol/src/task-thread.ts').TaskThreadPage>;
  }
  async taskThreadEvidence(id: string, attempt: string, query: import('../../../packages/protocol/src/task-thread.ts').TaskThreadEvidenceQuery = {}) {
    const response = await this.request(`/v1/tasks/thread-evidence?${new URLSearchParams({ id, attempt, ...Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])) })}`);
    if (!response.ok) throw new Error('Could not load tool details.');
    return response.json() as Promise<import('../../../packages/protocol/src/task-thread.ts').TaskThreadEvidence>;
  }
  async artifact(taskId: string, path: string) {
    const response = await this.request(`/v1/tasks/artifact?${new URLSearchParams({ id: taskId, path })}`);
    if (!response.ok) throw new Error('This delivered file is unavailable or has changed.');
    return response.json() as Promise<import('../../../packages/protocol/src/artifacts.ts').DeliveredArtifact>;
  }
  async knowledgeNeighborhood(id: string, revision?: string, after = 0): Promise<KnowledgeNeighborhood> {
    const query = new URLSearchParams({ id, after: String(after), ...(revision ? { revision } : {}) });
    const response = await this.request(`/v1/knowledge/neighborhood?${query}`);
    if (!response.ok) throw new Error('Connections are unavailable.');
    return await response.json() as KnowledgeNeighborhood;
  }
  async knowledgeGraphSearch(query: string, kind = '', after = 0) {
    const response = await this.request(`/v1/knowledge/search-connected?${new URLSearchParams({ query, kind, after: String(after) })}`);
    if (!response.ok) throw new Error('Could not search connected memory.');
    return response.json() as Promise<import('../../../packages/protocol/src/knowledge.ts').KnowledgeGraphPage>;
  }
  async knowledgeAbility(id: string, after = 0) {
    const response = await this.request(`/v1/knowledge/ability?${new URLSearchParams({ id, after: String(after) })}`);
    if (!response.ok) throw new Error('Could not inspect this ability.');
    return response.json() as Promise<import('../../../packages/protocol/src/knowledge.ts').KnowledgeAbility>;
  }
  async knowledgeHistory(id: string, before = 0) {
    const response = await this.request(`/v1/knowledge/history-page?${new URLSearchParams({ id, before: String(before) })}`);
    if (!response.ok) throw new Error('Could not load revision history.');
    return response.json() as Promise<import('../../../packages/protocol/src/knowledge.ts').KnowledgeHistory>;
  }
  async knowledgeProcessing(id: string) {
    const response = await this.request(`/v1/knowledge/processing?id=${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error('Could not load processing status.');
    return response.json() as Promise<import('../../../packages/protocol/src/knowledge.ts').KnowledgeProcessing>;
  }
  async retryIndex() {
    const response = await this.request('/v1/knowledge/index/retry', { method: 'POST' });
    if (!response.ok) throw new Error('Could not retry indexing.');
  }
  async dismissInput(id: string) {
    if (!this.snapshot.messages.some(message => message.commandId === id)) throw new Error('Only saved inputs can be dismissed.');
    await this.local.change(state => { if (!canDismissInput(id, this.snapshot, state)) throw new Error('This message still has work in progress.'); return { ...state, dismissed: [...new Set([...(state.dismissed ?? []), id])] }; });
    this.publish();
  }
  async dismissTask(id: string) {
    if (!this.snapshot.tasks?.some(task => task.id === id)) throw new Error('Unknown task.');
    await this.local.change(state => { const task = this.snapshot.tasks?.find(task => task.id === id); if (!task || !canDismissTask(task, this.snapshot, state)) throw new Error('Finish or stop this task before dismissing it.'); return { ...state, dismissedTasks: [...new Set([...(state.dismissedTasks ?? []), id])] }; });
    this.publish();
  }
  async dismissTaskAnswer(id: string) {
    if (!conversationTaskAnswers(this.snapshot).some(task => task.id === id && !task.sourceCommandId)) throw new Error('Unknown standalone task answer.');
    await this.local.change(state => { const task = this.snapshot.tasks?.find(task => task.id === id); if (!task || !canDismissTask(task, this.snapshot, state)) throw new Error('This answer still has work in progress.'); return { ...state, dismissedTaskAnswers: [...new Set([...(state.dismissedTaskAnswers ?? []), id])] }; });
    this.publish();
  }
  async restoreTaskAnswer(id: string) {
    if (!this.local.read().dismissedTaskAnswers?.includes(id)) throw new Error('Unknown dismissed task answer.');
    await this.local.change(state => ({ ...state, dismissedTaskAnswers: (state.dismissedTaskAnswers ?? []).filter(value => value !== id) }));
    this.publish();
  }
  async dismissAllTasks() {
    const policy = dismissalPolicy(this.snapshot, this.local.read());
    const ids = new Set((this.snapshot.tasks ?? []).filter(task => policy.task(task, true)).map(task => task.id));
    await this.local.change(state => {
      const current = dismissalPolicy(this.snapshot, state);
      return { ...state, dismissedTasks: [...new Set([...(state.dismissedTasks ?? []), ...(this.snapshot.tasks ?? []).filter(task => ids.has(task.id) && current.task(task, true)).map(task => task.id)])] };
    }); this.publish();
  }
  async restoreTask(id: string) {
    await this.local.change(state => ({ ...state, dismissedTasks: (state.dismissedTasks ?? []).filter(value => value !== id) }));
    this.publish();
  }
  async dismissAllInputs(insightIds: string[] = []) {
    if (!Array.isArray(insightIds) || insightIds.length > memoryInsightPageSize || insightIds.some(id => typeof id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
      throw new Error('Choose findings from the current page.');
    const policy = dismissalPolicy(this.snapshot, this.local.read());
    const ids = this.snapshot.messages.filter(message => policy.input(message.commandId)).map(message => message.commandId);
    const answerIds = conversationTaskAnswers(this.snapshot).filter(task => !task.sourceCommandId && policy.task(task)).map(task => task.id);
    const connection = this.connection;
    await Promise.all([...new Set(insightIds)].map(id => this.acknowledgeMemoryInsight(id)));
    if (connection !== this.connection) throw new Error('The selected server changed while messages were being dismissed.');
    await this.local.change(state => {
      const current = dismissalPolicy(this.snapshot, state), tasks = new Map(this.snapshot.tasks?.map(task => [task.id, task]));
      return { ...state, dismissed: [...new Set([...(state.dismissed ?? []), ...ids.filter(id => current.input(id))])],
        dismissedTaskAnswers: [...new Set([...(state.dismissedTaskAnswers ?? []), ...answerIds.filter(id => { const task = tasks.get(id); return task && current.task(task); })])] };
    });
    this.publish();
  }
  async restoreInput(id: string) {
    if (!this.local.read().dismissed?.includes(id)) throw new Error('Unknown dismissed input.');
    await this.local.change(state => ({ ...state, dismissed: (state.dismissed ?? []).filter(value => value !== id) }));
    this.publish();
    await this.latestConversation();
  }
  async answerTask(id: string, revision: number, questionId: string, answer: import('../../../packages/protocol/src/questions.ts').OwnerAnswer) {
    const command = parseTaskAction({ commandId: randomUUID(), taskId: id, revision, kind: 'answer', questionId, answer });
    await this.local.change(state => {
      if (state.controls?.some(entry => !entry.error && entry.command.kind === 'answer' && entry.command.questionId === questionId)) return state;
      return { ...state, controls: [...(state.controls ?? []).filter(entry => !entry.error || entry.command.taskId !== id), { command }] };
    });
    this.publish(); this.deliverPending();
  }
  async controlTask(id: string, revision: number, kind: TaskControl['kind']) {
    const command = parseTaskControl({ commandId: randomUUID(), taskId: id, revision, kind });
    if (!this.snapshot.tasks?.some(task => task.id === id) && !this.reviewTasks.has(id)) throw new Error('Unknown task.');
    await this.local.change(state => ({ ...state, controls: [...(state.controls ?? []).filter(entry => entry.command.taskId !== id || !entry.error), { command }] }));
    this.publish(); this.deliverPending();
  }
  start() {
    if (this.runner) return;
    if (this.lifetime.signal.aborted) this.lifetime = new AbortController();
    this.runner = this.run().finally(() => { this.runner = undefined; });
  }
  retry() { this.problem = 'Reconnecting. Your input is kept on this device.'; this.start(); this.requestController?.abort(); this.retryWake?.abort(); }
  async toolkitView(application: string, release: string): Promise<{ html: string; releaseId: string }> {
    const response = await this.request(`/v1/toolkit/view?application=${encodeURIComponent(application)}&release=${encodeURIComponent(release)}`);
    if (!response.ok) throw new Error('This application view is unavailable.');
    return response.json();
  }
  async showTaskBrowser(taskId: string) {
    const response = await this.request('/v1/tasks/browser', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId }) });
    if (!response.ok) throw new Error('That browser is closed. Continue the task to open a new session.');
  }
  async toolkit() {
    const response = await this.request('/v1/toolkit');
    if (!response.ok) throw new Error('Could not load applications.');
    return response.json() as Promise<import('../../../packages/protocol/src/toolkit.ts').ToolkitApplication[]>;
  }
  async runtimeState(): Promise<import('../../../packages/protocol/src/self-change.ts').RuntimeRecoveryState> {
    const response = await this.request('/v1/runtime');
    if (!response.ok) throw new Error('Runtime recovery is unavailable.');
    return response.json();
  }
  async restoreRuntime(id: string, expected: import('../../../packages/protocol/src/self-change.ts').ReleaseReference | null, engine = false, target?: import('../../../packages/protocol/src/self-change.ts').ReleaseReference | null) {
    const response = await this.request('/v1/runtime/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, expected, ...(target !== undefined ? { target } : {}), ...(engine ? { scope: 'engine' } : {}) }) });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({})) as { message?: string; error?: string | { message?: string } };
      const message = detail.message ?? (typeof detail.error === 'string' ? detail.error : detail.error?.message) ?? 'The runtime changed. Refresh before restoring.';
      throw new Error(`Restore request rejected: ${message}`);
    }
  }
  async runToolkit(command: import('../../../packages/protocol/src/toolkit.ts').ToolkitCommand) {
    await this.local.change(state => {
      const existing = state.toolkit?.find(entry => entry.command.commandId === command.commandId);
      if (existing && JSON.stringify(existing.command) !== JSON.stringify(command)) throw new Error('This action identity has different input.');
      return existing ? state : { ...state, toolkit: [...(state.toolkit ?? []).filter(entry => !entry.error || entry.command.action.application !== command.action.application), { command }] };
    });
    this.publish(); this.deliverPending();
  }
  async checkpointRequest(path = '', payload?: unknown): Promise<unknown> {
    const response = await this.request(`/v1/checkpoints${path}`, payload === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(120_000)]),
    });
    if (!response.ok) throw new Error('Checkpoint operation failed.');
    return response.json();
  }
  async deletionRequest(action: 'plan' | 'erase', payload: unknown): Promise<unknown> {
    const response = await this.request(`/v1/knowledge/deletion/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(120_000)]),
    });
    const result = await response.json() as { message?: string };
    if (response.status === 409) throw new Error('Connected memory changed. Close this review and check deletion again.');
    if (!response.ok) throw new Error(result.message ?? 'Could not finish deletion.');
    return result;
  }
  async modelRequest<T>(path: string, payload?: unknown, post = false, expectedConfigurationRevision?: string): Promise<T> {
    const response = await this.request(`/v1/models${path}`, { ...(post ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...(expectedConfigurationRevision ? { 'X-Ada-Model-Configuration-Revision': expectedConfigurationRevision } : {}) }, body: JSON.stringify(payload ?? {}) } : {}),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(45_000)]) });
    const value = await response.json() as { message?: string; error?: string };
    if (response.status === 404) throw new Error("Ada's background server is still running an older version.");
    if (response.status === 409 && value.error === 'configuration_changed') throw Object.assign(new Error(value.message ?? 'Model settings changed. Try again.'), { code: 'configuration_changed' });
    if (!response.ok) throw new Error(value.message ?? 'Model settings are unavailable.');
    return value as T;
  }
  async pluginRequest<T>(path = '', payload?: unknown, expectedHostId?: string, signal?: AbortSignal): Promise<T> {
    if (!['', '/command', '/catalog', '/archive', '/asset', '/view'].includes(path)) throw new Error('Unknown plugin request.');
    const connection = this.connection, epoch = this.connectionEpoch;
    const response = await this.request(`/v1/plugins${path}`, {
      ...(payload !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...(expectedHostId ? { 'X-Ada-Plugin-Host': expectedHostId } : {}) }, body: JSON.stringify(payload) } : {}),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(path === '/command' ? 600_000 : 60_000), ...signal ? [signal] : []]),
    });
    const value = await response.json() as { message?: string };
    if (connection !== this.connection || epoch !== this.connectionEpoch) throw new Error('The connected server changed. Refresh the plugin library.');
    if (response.status === 404) throw new Error('Update the Ada server to use its plugin library.');
    if (!response.ok) throw new Error(value.message ?? 'The plugin request could not finish. Your installed packages were preserved.');
    return value as T;
  }
  async threadHistoryRequest(path: string, payload?: unknown): Promise<unknown> {
    const connection = this.connection;
    const response = await this.request(`/v1/thread-history${path}`, payload === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const value = await response.json() as { message?: string; error?: string };
    if (!response.ok) throw new Error(value.message ?? value.error ?? 'Conversation history is unavailable.');
    if (connection !== this.connection) throw new Error('The selected server changed while reading conversation history.');
    return value;
  }
  async mediaConnection(input?: import('../../../packages/protocol/src/media.ts').MediaSettingsInput): Promise<import('../../../packages/protocol/src/media.ts').MediaState> {
    const connection = this.connection;
    const response = await this.request('/v1/media', input === undefined ? {} : {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    const value = await response.json() as import('../../../packages/protocol/src/media.ts').MediaState & { message?: string };
    if (!response.ok) throw new Error(value.message ?? value.error ?? 'Images and voice settings are unavailable.');
    if (connection !== this.connection) throw new Error('The selected server changed while editing media settings.');
    return value;
  }
  async dispose() {
    this.lifetime.abort();
    this.requestController?.abort();
    await this.runner;
    await this.delivery;
    await this.local.flush();
  }
  private request(path: string, options: RequestInit = {}) {
    if (!this.connection) throw new Error('Not connected.');
    return fetch(`http://${this.connection.host ?? '127.0.0.1'}:${this.connection.port}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${this.connection.token}`, ...options.headers },
      signal: options.signal ?? AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(10_000)]),
    });
  }
  private async acknowledgeKnown() {
    const known = new Set([...this.snapshot.messages.map(message => message.commandId), ...(this.snapshot.deletedInputs ?? [])]);
    if (this.local.read().outbox.some(entry => known.has(entry.command.commandId))) await this.local.acknowledge(known);
  }
  private async run() {
    let failures = 0;
    while (!this.lifetime.signal.aborted) {
      let healthySince: number | undefined;
      try {
        if (this.connectionState !== 'disconnected') { this.connectionState = 'connecting'; this.publish(); }
        const previous = this.snapshot, previousHost = this.historyHost;
        const connection = await this.connect(this.lifetime.signal);
        this.connection = connection;
        this.connectionEpoch++;
        if (this.lifetime.signal.aborted) break;
        this.historyGeneration++;
        let restored = await this.conversationPage();
        if (previous.history?.awayFromLatest && previous.messages.length && previousHost === connection.host) {
          const pages: Snapshot[] = [];
          let before: number | null = previous.messages.at(-1)!.sequence + 1;
          while (before && pages.reduce((count, page) => count + page.messages.length, 0) < Math.min(300, previous.messages.length)) {
            const page = await this.conversationPage(before); pages.push(page); before = page.history?.olderCursor ?? null;
          }
          const messages = pages.flatMap(page => page.messages).sort((a, b) => a.sequence - b.sequence).slice(-300), ids = new Set(messages.map(message => message.commandId));
          restored = { ...restored, messages, handling: pages.flatMap(page => page.handling ?? []).filter(item => ids.has(item.commandId)), history: { pageSize: 100, olderCursor: before, awayFromLatest: true } };
        }
        this.emit('alert-baseline', `${connection.host ?? '127.0.0.1'}:${connection.port}`, restored);
        this.snapshot = restored;
        this.historyHost = connection.host;
        await this.acknowledgeKnown();
        this.hasConnected = true;
        this.connectionState = 'connected'; this.problem = undefined; this.publish();
        this.requestController = new AbortController();
        const events = await this.request(`/v1/events?after=${this.snapshot.sequence}`, {
          signal: AbortSignal.any([this.lifetime.signal, this.requestController.signal]),
        });
        if (!events.ok || !events.body) throw new Error('Event connection unavailable.');
        healthySince = Date.now();
        this.deliverPending();
        const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        try {
          for (;;) {
            const result = await reader.read();
            if (result.done) break;
            buffer += result.value;
            let boundary: number;
            while ((boundary = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              const line = frame.split('\n').find(line => line.startsWith('data: '));
              if (!line) continue;
              const event = JSON.parse(line.slice(6)) as ConversationEvent;
              this.emit('alert-event', `${connection.host ?? '127.0.0.1'}:${connection.port}`, event);
              this.observePageEvent(event);
              this.snapshot = mergeEvent(this.snapshot, event);
              if (event.kind === 'input.accepted') await this.local.acknowledge(new Set([event.commandId]));
              await this.acknowledgeKnown();
              this.publish();
              if (event.kind === 'task.changed') await this.request('/v1/events/ack', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.snapshot.sequence),
              });
            }
          }
        } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
        throw new Error('Connection ended.');
      } catch {
        if (this.lifetime.signal.aborted) break;
        // Separate incidents get a fresh budget; rapid connect/drop loops stay bounded.
        if (healthySince !== undefined && Date.now() - healthySince >= 30_000) failures = 0;
        failures++;
        this.connection = undefined;
        this.connectionState = this.hasConnected ? 'disconnected' : 'connecting';
        this.problem = 'Reconnecting. Your input is kept on this device.';
        this.publish();
        this.retryWake = new AbortController();
        await delay(this.reconnectDelay(failures), undefined, { signal: AbortSignal.any([this.lifetime.signal, this.retryWake.signal]) }).catch(() => undefined);
        this.retryWake = undefined;
      }
    }
  }
  private deliverPending() {
    this.sendAgain = true;
    if (!this.sending) this.delivery = this.flush();
  }
  private async flush() {
    this.sendAgain = true;
    if (this.sending || !this.connection || this.lifetime.signal.aborted) return;
    this.sending = true;
    try {
      while (this.sendAgain && this.connection && !this.lifetime.signal.aborted) {
        this.sendAgain = false;
        for (const entry of this.local.read().controls ?? []) {
          if (entry.error) continue;
          const response = await this.request('/v1/tasks/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry.command) });
          if (response.status === 400 || response.status === 409) {
            await this.local.change(state => ({ ...state, controls: state.controls?.map(pending => pending.command.commandId === entry.command.commandId ? { ...pending, error: entry.command.kind === 'answer' ? 'This question changed before the answer arrived.' : 'The task changed. Try the control again.' } : pending) }));
          } else {
            if (!response.ok) throw new Error('Task control could not be delivered.');
            await this.local.change(state => ({ ...state, controls: state.controls?.filter(pending => pending.command.commandId !== entry.command.commandId) }));
          }
          this.publish();
        }
        for (const entry of this.local.read().toolkit ?? []) {
          if (this.local.read().controls?.some(control => !control.error)) { this.sendAgain = true; break; }
          if (entry.error) continue;
          const response = await this.request('/v1/toolkit/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry.command) });
          if (response.status === 400 || response.status === 409) {
            await this.local.change(state => ({ ...state, toolkit: state.toolkit?.map(item => item.command.commandId === entry.command.commandId ? { ...item, error: 'This action could not be accepted. Refresh the application before trying again.' } : item) }));
          } else {
            if (!response.ok) throw new Error('Application action could not be delivered.');
            await this.local.change(state => ({ ...state, toolkit: state.toolkit?.filter(item => item.command.commandId !== entry.command.commandId) }));
          }
          this.publish();
        }
        for (const entry of this.local.read().outbox) {
          if (this.local.read().controls?.some(control => !control.error)) { this.sendAgain = true; break; }
          if (entry.error) continue;
          let command = entry.command;
          if (this.connection?.host && command.attachments?.length) {
            const attachments = [];
            for (const item of command.attachments) {
              const bytes = await readAttachment(item.path);
              if (bytes.length !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.hash) throw new Error('The attachment changed before delivery.');
              const uploaded = await this.request('/v1/attachments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachment: item, data: bytes.toString('base64') }) });
              if (!uploaded.ok) throw new Error('The attachment could not reach the server. Reconnecting automatically.');
              attachments.push(await uploaded.json() as import('../../../packages/protocol/src/attachments.ts').Attachment);
            }
            command = { ...command, attachments };
          }
          const response = await this.request('/v1/input', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
          });
          if (response.status === 409 || response.status === 400) { await this.local.reject(entry.command.commandId); this.publish(); continue; }
          if (!response.ok) throw new Error('Input could not be delivered.');
          const event = await response.json() as ConversationEvent;
          this.observePageEvent(event);
          this.snapshot = mergeEvent(this.snapshot, event);
          await this.local.acknowledge(new Set([entry.command.commandId]));
          this.publish();
        }
      }
    } catch {
      this.requestController?.abort();
    } finally { this.sending = false; }
  }
}
