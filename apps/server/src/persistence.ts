import type { KnowledgeExperience, ExperienceMethod, ExperienceRequest } from './knowledge/experience.ts';
import type { DeletionPlan } from './knowledge/deletion.ts';
import type { CheckpointRestoration } from './restore.ts';
import type { KnowledgeImportStore, ImportMethod, ImportStoreRequest } from './knowledge/import-store.ts';
import type { CostSummary } from '../../../packages/protocol/src/costs.ts';
import { Worker } from 'node:worker_threads';
import { dirname, join, resolve } from 'node:path';
import type { InputCommand, InputAcceptedEvent, ConversationEvent, Snapshot, RuntimeInfo } from '../../../packages/protocol/src/index.ts';
import type { StoreRequest } from './worker.ts';
import type { ModelAttempt, ModelConfiguration } from '../../../packages/protocol/src/models.ts';
import type { WorkMethod, WorkRequest, WorkResult } from './work/persistence.ts';
import type { WorkStore } from './work/store.ts';
import type { InterpretationStore, InterpretationMethod, InterpretationRequest } from './conversation/store.ts';
import type { KnowledgeStore, KnowledgeMethod, KnowledgeRequest } from './knowledge/store.ts';
import type { KnowledgeSearch, SearchMethod, SearchRequest } from './knowledge/search.ts';
import type { KnowledgeContext, ContextMethod, ContextRequest } from './knowledge/activation.ts';
import type { RecallStore, RecallMethod, RecallStoreRequest } from './knowledge/recall-store.ts';
import type { KnowledgeIndex, IndexMethod, IndexRequest } from './knowledge/index-store.ts';
import type { ToolkitStore, ToolkitMethod, ToolkitRequest } from './toolkit/store.ts';
import type { KnowledgeTransfer, TransferMethod, TransferRequest } from './knowledge/transfer.ts';
import type { MemoryReviewJobs, ReviewMethod, ReviewRequest } from './knowledge/review-jobs.ts';
import type { ScheduleStore, ScheduleMethod, ScheduleRequest } from './scheduling/store.ts';
import type { MemoryInsights, InsightMethod, InsightRequest } from './knowledge/insights.ts';
import { storageFailureCode } from './storage-failure.ts';

type Request = StoreRequest extends infer R ? R extends StoreRequest ? Omit<R, 'id'> : never : never;
export class Persistence {
  private readonly worker: Worker;
  private nextId = 1;
  private failure?: Error;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  readonly ready: Promise<RuntimeInfo>;
  readonly dataDirectory: string;
  readonly databasePath: string;
  constructor(path: string) {
    this.databasePath = resolve(path);
    this.dataDirectory = dirname(resolve(path));
    this.ready = new Promise((resolve, reject) => this.pending.set(0, { resolve: value => resolve(value as RuntimeInfo), reject }));
    this.worker = new Worker(join(__dirname, 'worker.cjs'), { workerData: { path } });
    this.worker.on('message', (message: { id: number; value?: unknown; error?: string; detail?: string; failureCode?: string }) => {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending?.reject(Object.assign(new Error(message.error), { detail: message.detail,
        ...(storageFailureCode({ code: message.failureCode }) ? { code: message.failureCode } : {}) })); else pending?.resolve(message.value);
    });
    const fail = () => {
      this.failure = new Error('storage_unavailable');
      for (const pending of this.pending.values()) pending.reject(this.failure);
      this.pending.clear();
    };
    this.worker.on('error', fail);
    this.worker.on('exit', fail);
  }
  private request<T>(request: Request): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject });
      this.worker.postMessage({ ...request, id });
    });
  }
  accept(command: InputCommand) { return this.request<InputAcceptedEvent>({ kind: 'accept', command }); }
  insights<K extends InsightMethod>(method: K, ...args: Parameters<MemoryInsights[K]>): Promise<ReturnType<MemoryInsights[K]>> {
    return this.request({ kind: 'insights', request: { method, args } as InsightRequest });
  }
  schedules<K extends ScheduleMethod>(method: K, ...args: Parameters<ScheduleStore[K]>): Promise<ReturnType<ScheduleStore[K]>> {
    return this.request({ kind: 'schedules', request: { method, args } as ScheduleRequest });
  }
  reviews<K extends ReviewMethod>(method: K, ...args: Parameters<MemoryReviewJobs[K]>): Promise<ReturnType<MemoryReviewJobs[K]>> {
    return this.request({ kind: 'reviews', request: { method, args } as ReviewRequest });
  }
  transfer<K extends TransferMethod>(method: K, ...args: Parameters<KnowledgeTransfer[K]>): Promise<ReturnType<KnowledgeTransfer[K]>> {
    return this.request({ kind: 'transfer', request: { method, args } as TransferRequest });
  }
  backup(destination: string) { return this.request<void>({ kind: 'backup', destination }); }
  deletionPlan(roots: string[]) { return this.request<DeletionPlan>({ kind: 'deletionPlan', roots }); }
  restorePreview(path: string) { return this.request<ReturnType<CheckpointRestoration['preview']>>({ kind: 'restorePreview', path }); }
  restoreReceipt(restoreId: string) { return this.request<ReturnType<CheckpointRestoration['receipt']>>({ kind: 'restoreReceipt', restoreId }); }
  restoreCheckpoint(restoreId: string, checkpointId: string, path: string) { return this.request<ReturnType<CheckpointRestoration['restore']>>({ kind: 'restoreCheckpoint', restoreId, checkpointId, path }); }
  deletionReceipt(deletionId: string) { return this.request<{ plan: DeletionPlan; state: 'files_pending' | 'complete'; error: string | null } | undefined>({ kind: 'deletionReceipt', deletionId }); }
  eraseKnowledge(deletionId: string, roots: string[], fingerprint: string) { return this.request<DeletionPlan>({ kind: 'eraseKnowledge', deletionId, roots, fingerprint }); }
  pendingDeletionFiles() { return this.request<{ id: string; plan: DeletionPlan }[]>({ kind: 'pendingDeletionFiles' }); }
  finishDeletionFiles(deletionId: string, error: string | null) { return this.request<boolean>({ kind: 'finishDeletionFiles', deletionId, error }); }
  snapshot(page?: import('../../../packages/protocol/src/index.ts').ConversationPageRequest) { return this.request<Snapshot>({ kind: 'snapshot', ...(page ? { page } : {}) }); }
  desktopTasks() { return this.request<import('../../../packages/protocol/src/work.ts').WorkSnapshot>({ kind: 'desktopTasks' }); }
  eventSequence() { return this.request<number>({ kind: 'eventSequence' }); }
  events(after: number) { return this.request<ConversationEvent[]>({ kind: 'events', after }); }
  acknowledgeEvents(sequence: number) { return this.request<void>({ kind: 'acknowledgeEvents', sequence }); }
  modelConfiguration() { return this.request<ModelConfiguration | undefined>({ kind: 'modelConfiguration' }); }
  saveModelConfiguration(configuration: ModelConfiguration) { return this.request<void>({ kind: 'saveModelConfiguration', configuration }); }
  costs(dayStart: string) { return this.request<CostSummary>({ kind: 'costs', dayStart }); }
  accounting(request: import('./models/accounting-store.ts').AccountingRequest) { return this.request<unknown>({ kind: 'accounting', request }); }
  modelAttempt(attemptId: string) { return this.request<ModelAttempt | undefined>({ kind: 'modelAttempt', attemptId }); }
  beginModelAttempt(attempt: ModelAttempt, fingerprint: string) { return this.request<{ attempt: ModelAttempt; created: boolean }>({ kind: 'beginModelAttempt', attempt, fingerprint }); }
  saveModelAttempt(attempt: ModelAttempt) { return this.request<void>({ kind: 'saveModelAttempt', attempt }); }
  recoverModelAttempts() { return this.request<void>({ kind: 'recoverModelAttempts' }); }
  unreviewedModelCharge(model: string) { return this.request<ModelAttempt | undefined>({ kind: 'unreviewedModelCharge', model }); }
  reviewModelCharge(attemptId: string) { return this.request<void>({ kind: 'reviewModelCharge', attemptId }); }
  work<K extends WorkMethod>(method: K, ...args: Parameters<WorkStore[K]>): Promise<WorkResult<K>> {
    return this.request<WorkResult<K>>({ kind: 'work', request: { method, args } as WorkRequest });
  }
  toolkit<K extends ToolkitMethod>(method: K, ...args: Parameters<ToolkitStore[K]>): Promise<ReturnType<ToolkitStore[K]>> {
    return this.request({ kind: 'toolkit', request: { method, args } as ToolkitRequest });
  }
  importing<K extends ImportMethod>(method: K, ...args: Parameters<KnowledgeImportStore[K]>): Promise<ReturnType<KnowledgeImportStore[K]>> {
    return this.request({ kind: 'importing', request: { method, args } as ImportStoreRequest });
  }
  experience<K extends ExperienceMethod>(method: K, ...args: Parameters<KnowledgeExperience[K]>): Promise<ReturnType<KnowledgeExperience[K]>> {
    return this.request({ kind: 'experience', request: { method, args } as ExperienceRequest });
  }
  async close() {
    try { if (!this.failure) await this.request<void>({ kind: 'close' }); }
    catch (error) { if (!this.failure) throw error; }
    finally { await this.worker.terminate(); }
  }
  indexing<K extends IndexMethod>(method: K, ...args: Parameters<KnowledgeIndex[K]>): Promise<ReturnType<KnowledgeIndex[K]>> {
    return this.request({ kind: 'indexing', request: { method, args } as IndexRequest });
  }
  context<K extends ContextMethod>(method: K, ...args: Parameters<KnowledgeContext[K]>): Promise<ReturnType<KnowledgeContext[K]>> {
    return this.request({ kind: 'context', request: { method, args } as ContextRequest });
  }
  recall<K extends RecallMethod>(method: K, ...args: Parameters<RecallStore[K]>): Promise<ReturnType<RecallStore[K]>> {
    return this.request({ kind: 'recall', request: { method, args } as RecallStoreRequest });
  }
  search<K extends SearchMethod>(method: K, ...args: Parameters<KnowledgeSearch[K]>): Promise<ReturnType<KnowledgeSearch[K]>> {
    return this.request({ kind: 'search', request: { method, args } as SearchRequest });
  }
  knowledge<K extends KnowledgeMethod>(method: K, ...args: Parameters<KnowledgeStore[K]>): Promise<ReturnType<KnowledgeStore[K]>> {
    return this.request({ kind: 'knowledge', request: { method, args } as KnowledgeRequest });
  }
  interpretation<K extends InterpretationMethod>(method: K, ...args: Parameters<InterpretationStore[K]>): Promise<ReturnType<InterpretationStore[K]>> {
    return this.request({ kind: 'interpretation', request: { method, args } as InterpretationRequest });
  }
}

/** Preserve control codes in Error.message while exposing deliberate validation feedback to tools. */
export function persistenceDetail(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const detail = (error as Error & { detail?: unknown }).detail;
  return typeof detail === 'string' ? detail : error.message;
}
