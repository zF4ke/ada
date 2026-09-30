import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mergeEvent, type Connection, type ConversationEvent, type DesktopState, type Snapshot } from '../../../packages/protocol/src/index.ts';
import { LocalStateStore } from './local-state.ts';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readAttachment } from '../../../packages/protocol/src/attachment-files.ts';
import { parseTaskAction, parseTaskControl, type TaskControl } from '../../../packages/protocol/src/work.ts';
import type { InputKnowledge, KnowledgeNeighborhood } from '../../../packages/protocol/src/knowledge.ts';
import type { IndexState } from '../../../packages/protocol/src/retrieval.ts';

/** Owns connection/replay and outbox delivery. Renderer state is a projection. */
export class ConversationClient extends EventEmitter {
  private snapshot: Snapshot = { version: 1, sequence: 0, messages: [] };
  private connectionState: DesktopState['connection'] = 'connecting';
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

  constructor(readonly local: LocalStateStore, private readonly connect: (signal?: AbortSignal) => Promise<Connection>,
    private readonly reconnectDelay = (failures: number) => Math.min(30_000, 500 * 2 ** Math.min(failures, 6))) { super(); }
  state(): DesktopState { return { connection: this.connectionState, snapshot: this.snapshot, local: this.local.read(), error: this.problem }; }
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
  async indexStatus(): Promise<IndexState | null> {
    const response = await this.request('/v1/knowledge/index');
    if (!response.ok) throw new Error('Indexing progress is unavailable.');
    return await response.json() as IndexState | null;
  }
  async browseKnowledge(query: string, kind = '', after = 0) {
    const response = await this.request(`/v1/knowledge?${new URLSearchParams({ query, kind, after: String(after), summary: 'true' })}`);
    if (!response.ok) throw new Error('Could not load memory.');
    return response.json() as Promise<{ records: import('../../../packages/protocol/src/knowledge.ts').KnowledgeSummary[]; nextCursor: number | null }>;
  }
  async knowledgeRecord(id: string, revision?: string) {
    const response = await this.request(`/v1/knowledge/record?${new URLSearchParams({ id, ...(revision ? { revision } : {}) })}`);
    if (!response.ok) throw new Error('This memory record is unavailable.');
    return response.json() as Promise<import('../../../packages/protocol/src/knowledge.ts').KnowledgeRevision>;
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
    await this.local.change(state => ({ ...state, dismissed: [...new Set([...(state.dismissed ?? []), id])] }));
    this.publish();
  }
  async dismissTask(id: string) {
    if (!this.snapshot.tasks?.some(task => task.id === id)) throw new Error('Unknown task.');
    await this.local.change(state => ({ ...state, dismissedTasks: [...new Set([...(state.dismissedTasks ?? []), id])] }));
    this.publish();
  }
  async restoreTask(id: string) {
    await this.local.change(state => ({ ...state, dismissedTasks: (state.dismissedTasks ?? []).filter(value => value !== id) }));
    this.publish();
  }
  async dismissAllInputs() {
    const ids = this.snapshot.messages.map(message => message.commandId);
    await this.local.change(state => ({ ...state, dismissed: [...new Set([...(state.dismissed ?? []), ...ids])] }));
    this.publish();
  }
  async restoreInput(id: string) {
    if (!this.snapshot.messages.some(message => message.commandId === id)) throw new Error('Unknown saved input.');
    await this.local.change(state => ({ ...state, dismissed: (state.dismissed ?? []).filter(value => value !== id) }));
    this.publish();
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
    if (!this.snapshot.tasks?.some(task => task.id === id)) throw new Error('Unknown task.');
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
  async restoreRuntime(id: string, expected: import('../../../packages/protocol/src/self-change.ts').ReleaseReference | null, engine = false) {
    const response = await this.request('/v1/runtime/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, expected, ...(engine ? { scope: 'engine' } : {}) }) });
    if (!response.ok) throw new Error('The runtime changed. Refresh before restoring.');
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
  async modelRequest<T>(path: string, payload?: unknown, post = false): Promise<T> {
    const response = await this.request(`/v1/models${path}`, { ...(post ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload ?? {}) } : {}),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(45_000)]) });
    const value = await response.json() as { message?: string };
    if (response.status === 404) throw new Error('Adaâ€™s background server is still running an older version.');
    if (!response.ok) throw new Error(value.message ?? 'Model settings are unavailable.');
    return value as T;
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
        this.connection = await this.connect(this.lifetime.signal);
        if (this.lifetime.signal.aborted) break;
        const response = await this.request('/v1/conversation');
        if (!response.ok) throw new Error('Snapshot unavailable.');
        this.snapshot = await response.json() as Snapshot;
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
              this.snapshot = mergeEvent(this.snapshot, event);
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
