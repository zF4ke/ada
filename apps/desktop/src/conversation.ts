import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { mergeEvent, type Connection, type ConversationEvent, type DesktopState, type Snapshot } from '../../../packages/protocol/src/index.ts';
import { LocalStateStore } from './local-state.ts';

/** Owns connection/replay and outbox delivery. Renderer state is a projection. */
export class ConversationClient extends EventEmitter {
  private snapshot: Snapshot = { version: 1, sequence: 0, messages: [] };
  private connectionState: DesktopState['connection'] = 'connecting';
  private connection?: Connection;
  private lifetime = new AbortController();
  private requestController?: AbortController;
  private sending = false;
  private delivery: Promise<void> = Promise.resolve();
  private sendAgain = false;
  private problem?: string;
  private runner?: Promise<void>;

  constructor(readonly local: LocalStateStore, private readonly connect: () => Promise<Connection>) { super(); }
  state(): DesktopState { return { connection: this.connectionState, snapshot: this.snapshot, local: this.local.read(), error: this.problem }; }
  private publish() { this.emit('state', this.state()); }
  async submit(content: string) {
    await this.local.submit(content);
    this.publish();
    this.deliverPending();
  }
  async dismissInput(id: string) {
    if (!this.snapshot.messages.some(message => message.commandId === id)) throw new Error('Only saved inputs can be dismissed.');
    await this.local.change(state => ({ ...state, dismissed: [...new Set([...(state.dismissed ?? []), id])] }));
    this.publish();
  }
  async restoreInputs() {
    await this.local.change(state => ({ ...state, dismissed: [] }));
    this.publish();
  }
  start() {
    if (this.runner) return;
    if (this.lifetime.signal.aborted) this.lifetime = new AbortController();
    this.runner = this.run().finally(() => { this.runner = undefined; });
  }
  retry() { this.problem = undefined; this.start(); this.requestController?.abort(); }
  async modelRequest<T>(path: string, payload?: unknown, post = false): Promise<T> {
    const response = await this.request(`/v1/models${path}`, { ...(post ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload ?? {}) } : {}),
      signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(45_000)]) });
    const value = await response.json() as { message?: string };
    if (response.status === 404) throw new Error('Ada’s background server is still running an older version.');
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
    return fetch(`http://127.0.0.1:${this.connection.port}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${this.connection.token}`, ...options.headers },
      signal: options.signal ?? AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(10_000)]),
    });
  }
  private async acknowledgeKnown() {
    const known = new Set(this.snapshot.messages.map(message => message.commandId));
    if (this.local.read().outbox.some(entry => known.has(entry.command.commandId))) await this.local.acknowledge(known);
  }
  private async run() {
    let failures = 0;
    while (!this.lifetime.signal.aborted && failures < 3) {
      let healthySince: number | undefined;
      try {
        this.connectionState = 'connecting'; this.publish();
        this.connection = await this.connect();
        if (this.lifetime.signal.aborted) break;
        const response = await this.request('/v1/conversation');
        if (!response.ok) throw new Error('Snapshot unavailable.');
        this.snapshot = await response.json() as Snapshot;
        await this.acknowledgeKnown();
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
        this.connectionState = 'disconnected';
        this.problem = failures < 3 ? 'Reconnecting. Your input is kept on this device.' : 'Could not reconnect. Your input is kept on this device.';
        this.publish();
        if (failures < 3) await delay(500 * 2 ** failures, undefined, { signal: this.lifetime.signal }).catch(() => undefined);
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
        for (const entry of this.local.read().outbox) {
          if (entry.error) continue;
          const response = await this.request('/v1/input', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry.command),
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
