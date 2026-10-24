import { executeExperience, type ExperienceRequest } from './knowledge/experience.ts';
import { executeImport, type ImportStoreRequest } from './knowledge/import-store.ts';
import { parentPort, workerData } from 'node:worker_threads';
import { ConversationStore } from './store.ts';
import { CommandError, type InputCommand } from '../../../packages/protocol/src/index.ts';
import type { ModelAttempt, ModelConfiguration } from '../../../packages/protocol/src/models.ts';
import { executeWork, type WorkRequest } from './work/persistence.ts';
import { executeInterpretation, type InterpretationRequest } from './conversation/store.ts';
import { executeKnowledge, type KnowledgeRequest } from './knowledge/store.ts';
import { executeSearch, type SearchRequest } from './knowledge/search.ts';
import { executeContext, type ContextRequest } from './knowledge/activation.ts';
import { executeRecall, type RecallStoreRequest } from './knowledge/recall-store.ts';
import { executeIndex, type IndexRequest } from './knowledge/index-store.ts';
import { executeToolkit, type ToolkitRequest } from './toolkit/store.ts';
import { executeTransfer, type TransferRequest } from './knowledge/transfer.ts';
import { executeAccounting, type AccountingRequest } from './models/accounting-store.ts';
import { executeReview, type ReviewRequest } from './knowledge/review-jobs.ts';
import { executeSchedule, type ScheduleRequest } from './scheduling/store.ts';
import { executeInsight, type InsightRequest } from './knowledge/insights.ts';
import { storageFailureCode } from './storage-failure.ts';
import { TextProjectionPump } from './knowledge/text-projection.ts';

export type StoreRequest = { id: number } & (
  { kind: 'recall'; request: RecallStoreRequest } |
  { kind: 'insights'; request: InsightRequest } |
  { kind: 'schedules'; request: ScheduleRequest } |
  { kind: 'reviews'; request: ReviewRequest } |
  { kind: 'accounting'; request: AccountingRequest } |
  { kind: 'transfer'; request: TransferRequest } |
  { kind: 'toolkit'; request: ToolkitRequest } |
  { kind: 'restorePreview'; path: string } | { kind: 'restoreReceipt'; restoreId: string } |
  { kind: 'restoreCheckpoint'; restoreId: string; checkpointId: string; path: string } |
  { kind: 'deletionReceipt'; deletionId: string } |
  { kind: 'deletionPlan'; roots: string[] } | { kind: 'eraseKnowledge'; deletionId: string; roots: string[]; fingerprint: string } |
  { kind: 'pendingDeletionFiles' } | { kind: 'finishDeletionFiles'; deletionId: string; error: string | null } |
  { kind: 'backup'; destination: string } |
  { kind: 'accept'; command: InputCommand } | { kind: 'snapshot'; page?: import('../../../packages/protocol/src/index.ts').ConversationPageRequest } |
  { kind: 'desktopTasks' } | { kind: 'eventSequence' } | { kind: 'events'; after: number } | { kind: 'acknowledgeEvents'; sequence: number } | { kind: 'close' } |
  { kind: 'modelConfiguration' } | { kind: 'saveModelConfiguration'; configuration: ModelConfiguration } |
  { kind: 'costs'; dayStart: string } | { kind: 'modelAttempt'; attemptId: string } | { kind: 'beginModelAttempt'; attempt: ModelAttempt; fingerprint: string } |
  { kind: 'saveModelAttempt'; attempt: ModelAttempt } | { kind: 'recoverModelAttempts' } | { kind: 'unreviewedModelCharge'; model: string } | { kind: 'reviewModelCharge'; attemptId: string } |
  { kind: 'work'; request: WorkRequest } | { kind: 'interpretation'; request: InterpretationRequest } | { kind: 'knowledge'; request: KnowledgeRequest } | { kind: 'search'; request: SearchRequest } | { kind: 'context'; request: ContextRequest } | { kind: 'indexing'; request: IndexRequest } | { kind: 'importing'; request: ImportStoreRequest } | { kind: 'experience'; request: ExperienceRequest }
);
const port = parentPort!;
try {
  const store = new ConversationStore(workerData.path);
  let closed = false;
  let maintenance: ReturnType<typeof setTimeout>;
  const maintain = () => {
    if (closed) return;
    let delay = 30_000;
    try { if (store.maintainContextStorage().progressed) delay = 25; }
    catch (error) { console.error('Context storage maintenance paused.', storageFailureCode(error) ?? 'storage_failure'); }
    maintenance = setTimeout(maintain, delay); maintenance.unref();
  };
  maintenance = setTimeout(maintain, 1000); maintenance.unref();
  const text = new TextProjectionPump({ pending: () => store.search.textPending(), page: () => store.search.synchronizePage() });
  port.postMessage({ id: 0, value: store.runtime });
  port.on('message', async (request: StoreRequest) => {
    try {
      if (request.kind === 'search' && !['references', 'textPending', 'synchronizePage'].includes(request.request.method) ||
        request.kind === 'context' && request.request.method === 'offer' ||
        request.kind === 'indexing' && ['project', 'plan', 'begin', 'finish'].includes(request.request.method) ||
        request.kind === 'importing' && request.request.method === 'page') {
        // Recheck after every shared wait. A different request may have changed
        // canonical evidence while another consumer was waiting for this pump.
        while (store.search.textPending()) await text.ready();
      }
      let value;
      switch (request.kind) {
        case 'recall': value = executeRecall(store.recall, request.request); break;
        case 'insights': value = executeInsight(store.insights, request.request); break;
        case 'schedules': value = executeSchedule(store.schedules, request.request); break;
        case 'reviews': value = executeReview(store.reviews, request.request); break;
        case 'accounting': value = executeAccounting(store.accounting, request.request); break;
        case 'transfer': value = executeTransfer(store.transfer, request.request); break;
        case 'toolkit': value = executeToolkit(store.toolkit, request.request); break;
        case 'deletionReceipt': value = store.deletionReceipt(request.deletionId); break;
        case 'restorePreview': value = store.restorePreview(request.path); break;
        case 'restoreReceipt': value = store.restoreReceipt(request.restoreId); break;
        case 'restoreCheckpoint': value = store.restoreCheckpoint(request.restoreId, request.checkpointId, request.path); break;
        case 'deletionPlan': value = store.deletionPlan(request.roots); break;
        case 'eraseKnowledge': value = store.eraseKnowledge(request.deletionId, request.roots, request.fingerprint); break;
        case 'pendingDeletionFiles': value = store.pendingDeletionFiles(); break;
        case 'finishDeletionFiles': value = store.finishDeletionFiles(request.deletionId, request.error); break;
        case 'backup': await store.backup(request.destination); break;
        case 'accept': value = store.accept(request.command); break;
        case 'snapshot': value = store.snapshot(request.page); break;
        case 'desktopTasks': value = store.desktopTasks(); break;
        case 'eventSequence': value = store.eventSequence(); break;
        case 'events': value = store.events(request.after); break;
        case 'acknowledgeEvents': store.acknowledgeEvents(request.sequence); break;
        case 'modelConfiguration': value = store.modelConfiguration(); break;
        case 'saveModelConfiguration': store.saveModelConfiguration(request.configuration); break;
        case 'costs': value = store.costs(request.dayStart); break;
        case 'modelAttempt': value = store.modelAttempt(request.attemptId); break;
        case 'beginModelAttempt': value = store.beginModelAttempt(request.attempt, request.fingerprint); break;
        case 'saveModelAttempt': store.saveModelAttempt(request.attempt); break;
        case 'recoverModelAttempts': store.recoverModelAttempts(); break;
        case 'unreviewedModelCharge': value = store.unreviewedModelCharge(request.model); break;
        case 'reviewModelCharge': store.reviewModelCharge(request.attemptId); break;
        case 'work': value = executeWork(store.work, request.request); break;
        case 'interpretation': value = executeInterpretation(store.interpretation, request.request); break;
        case 'knowledge': value = executeKnowledge(store.knowledge, request.request); break;
        case 'search': value = executeSearch(store.search, request.request); break;
        case 'context': value = executeContext(store.context, request.request); break;
        case 'indexing': value = executeIndex(store.indexing, request.request); break;
        case 'importing': value = executeImport(store.importing, request.request); break;
        case 'experience': value = executeExperience(store.experience, request.request); break;
        case 'close': closed = true; clearTimeout(maintenance); store.close(); break;
      }
      port.postMessage({ id: request.id, value });
      if (closed) port.close();
    } catch (error) {
      port.postMessage({ id: request.id, error: error instanceof CommandError ? error.code : 'storage_failure', ...(error instanceof CommandError ? { detail: error.message } : {}),
        ...(storageFailureCode(error) ? { failureCode: storageFailureCode(error) } : {}) });
    }
  });
} catch { port.postMessage({ id: 0, error: 'Storage could not be opened with the required engine and schema.' }); port.close(); }
