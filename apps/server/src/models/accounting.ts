import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { Persistence } from '../persistence.ts';
import { ModelCredentials } from './credentials.ts';
import { ModelError } from './json.ts';
import { OpenRouter } from './openrouter.ts';
import { supportsAccounting } from './accounting-store.ts';

/** Reconciles recorded request IDs. This service never dispatches inference. */
export class AccountingReconciler {
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private started = false;
  private readonly lifetime = new AbortController();
  constructor(private readonly persistence: Persistence, private readonly adapter: OpenRouter, private readonly credentials: ModelCredentials,
    private readonly updated: (attempt: ModelAttempt) => void = () => {}, private readonly now = () => new Date()) {}
  start() {
    if (!this.timer && !this.lifetime.signal.aborted) {
      this.timer = setTimeout(() => { this.timer = undefined; void this.runOnce().finally(() => this.start()); }, this.started ? 15_000 : 1000);
      this.started = true;
    }
  }
  runOnce(): Promise<void> {
    if (this.pending) return this.pending;
    const pending = this.run().finally(() => { if (this.pending === pending) this.pending = undefined; });
    this.pending = pending; return pending;
  }
  private async run() {
    if (this.lifetime.signal.aborted) return;
    try {
      if (!this.credentials.configured()) return;
      const backoff = await this.persistence.accounting({ method: 'backoff' }) as string | null;
      if (backoff && Date.parse(backoff) > this.now().getTime()) return;
      const key = this.credentials.get();
      const attempts = await this.persistence.accounting({ method: 'due', now: this.now().toISOString() }) as ModelAttempt[];
      for (const attempt of attempts) {
        if (this.lifetime.signal.aborted) break;
        if (!supportsAccounting(attempt)) continue;
        let usage, error: string | undefined, retryAfterMs: number | undefined;
        try { usage = await this.adapter.usage(attempt.providerId!, key, AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5000)])); }
        catch (failure) { if (this.lifetime.signal.aborted) break; error = failure instanceof ModelError ? failure.code : 'transport'; retryAfterMs = failure instanceof ModelError ? failure.retryAfterMs : undefined; }
        const updated = await this.persistence.accounting({ method: 'report', id: attempt.id, usage, error, retryAfterMs, now: this.now().toISOString() }) as ModelAttempt | undefined;
        if (updated) this.updated(updated);
        if (error === 'authentication' || error === 'rate_limited' || error === 'credit_exhausted') break;
      }
    } catch { /* A later pass resumes from durable state after storage or credential recovery. */ }
  }
  async close() { this.lifetime.abort(); if (this.timer) clearTimeout(this.timer); await this.pending; }
}
