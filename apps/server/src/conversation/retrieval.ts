import { adaptiveRecall } from '../knowledge/recall.ts';
import type { RecallFacetRequest } from '../../../../packages/protocol/src/retrieval.ts';
import { persistenceDetail, type Persistence } from '../persistence.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { InterpretationJob } from './store.ts';
import type { SemanticIndex } from '../knowledge/indexer.ts';
import { readThreadHistoryTool, threadHistoryTools } from '../thread-history/tools.ts';
import { inspectHostEnvironment } from '../host-environment.ts';
import { interfaceContract } from './interface-contract.ts';
import { inspectExternalProjects } from '../toolkit/external-projects.ts';

type Tool = NonNullable<ModelAttempt['tools']>[number];
/** Read-only conversation tools return actionable validation errors to the same model turn. */
export type ConversationReadStore = Pick<Persistence, 'interpretation' | 'work' | 'schedules' | 'search' | 'experience' | 'knowledge'> & Partial<Pick<Persistence, 'recall'>> & Partial<Pick<Persistence, 'dataDirectory'>>;
export async function readConversationTool(persistence: ConversationReadStore, tool: Tool, job: Pick<InterpretationJob, 'commandId' | 'targetId'>,
  signal: AbortSignal, retrieval?: Pick<SemanticIndex, 'query'>): Promise<{ value: unknown; rejected: boolean }> {
  let value: unknown;
  try {
    if (tool.name === 'inspect_interface_contract') return { value: interfaceContract(), rejected: false };
    if (tool.name === 'inspect_external_projects') return { value: persistence.dataDirectory ? await inspectExternalProjects(persistence.dataDirectory) : { unavailable: true }, rejected: false };
    if (tool.name === 'inspect_host_environment') return { value: await inspectHostEnvironment(persistence.dataDirectory), rejected: false };
    if (threadHistoryTools.some(item => item.function.name === tool.name)) return { value: readThreadHistoryTool(tool.name, tool.arguments), rejected: false };
    if (tool.name === 'inspect_conversation_failure') return { value: await persistence.interpretation('diagnostics', tool.arguments.commandId as string | undefined, tool.arguments.before as number | undefined), rejected: false };
    if (tool.name === 'inspect_task_progress') {
      const task = await persistence.work('task', tool.arguments.taskId as string);
      const result = (task?.continuation as { result?: unknown } | null)?.result;
      value = task ? { taskId: task.id, purpose: task.purpose, goal: task.goal, intent: task.intent, status: task.status, waitReason: task.waitReason, updatedAt: task.updatedAt,
        progress: await persistence.work('progress', task.id), result } : { unavailable: true };
    }
    else if (tool.name === 'conversation_history') value = await persistence.interpretation('history', job.commandId, tool.arguments.query as string, tool.arguments.cursor as number | undefined, tool.arguments.direction as 'before' | 'after' | undefined);
    else if (tool.name === 'inspect_schedules') {
      if (tool.arguments.scheduleId !== undefined) value = await persistence.schedules('get', tool.arguments.scheduleId as string) ?? { unavailable: true };
      else {
        const page = await persistence.schedules('page', tool.arguments.before as number | undefined, tool.arguments.includeFinished as boolean | undefined);
        value = { items: page.items.map(schedule => ({ ...schedule, text: schedule.text.slice(0, 500), textTruncated: schedule.text.length > 500 })), nextCursor: page.nextCursor };
      }
    }
    else if (tool.name === 'search_knowledge') {
      const query = { text: tool.arguments.query as string, directIds: tool.arguments.directIds as string[], ...(job.targetId ? { taskId: job.targetId } : {}) };
      if (persistence.recall) {
        const store = persistence as ConversationReadStore & Pick<Persistence, 'recall'>;
        const scope = { commandId: job.commandId, ...(job.targetId ? { taskId: job.targetId } : {}) };
        const previous = tool.arguments.receiptId ? await store.recall('inspect', tool.arguments.receiptId as string) : (await store.recall('list', { ...scope, limit: 1 })).items[0];
        if (previous && (previous.scope.commandId !== scope.commandId || previous.scope.taskId !== scope.taskId)) throw Object.assign(new Error('invalid_input'), { detail: 'The recall receipt belongs to another request.' });
        const facets = tool.arguments.facets as RecallFacetRequest[] | undefined;
        const brief = typeof tool.arguments.topic === 'string' ? { topic: tool.arguments.topic, useBriefs: true } : {};
        value = previous ? await adaptiveRecall(store, retrieval).expand(previous, facets ?? [{ id: 'question', query: query.text, directIds: query.directIds }], signal, brief)
          : await adaptiveRecall(store, retrieval).prepare({ question: query.text, scope, facets, existing: [], ...brief }, signal);
      } else value = await persistence.search('query', retrieval ? await retrieval.query(query, signal) : query);
    }
    else if (tool.name === 'inspect_task_experience') value = await persistence.experience('inspect', tool.arguments.taskId as string, tool.arguments.after as number | undefined);
    else if (tool.name === 'inspect_knowledge_evidence') value = await persistence.experience('evidence', tool.arguments.recordId as string);
    else if (tool.name === 'inspect_knowledge') value = (tool.arguments.connectionsAfter !== undefined
      ? await persistence.knowledge('connections', tool.arguments.recordId as string, tool.arguments.revisionId as string | undefined, tool.arguments.connectionsAfter as number, tool.arguments.connectionLimit as number | undefined)
      : await persistence.knowledge('inspectPassage', tool.arguments.recordId as string, tool.arguments.revisionId as string | undefined, tool.arguments.start as number | undefined, tool.arguments.end as number | undefined)) ?? { unavailable: true };
    else throw new Error('The interpreter proposed an unavailable tool.');
    return { value, rejected: false };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'invalid_input') throw error;
    return { rejected: true, value: { error: { code: error.message, tool: tool.name,
      message: persistenceDetail(error, 'The read arguments were rejected.') } } };
  }
}
