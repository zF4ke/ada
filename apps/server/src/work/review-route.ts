import { randomUUID } from 'node:crypto';
import { isLocalModel, type LocalModelConfiguration, type ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import type { Task } from '../../../../packages/protocol/src/work.ts';

// Bound the restart context; earlier receipts remain available through task history.
export const reviewRoutePolicy = { retainedOperationLimit: 32 } as const;

const routeFailures = new Set(['model_disabled', 'model_unavailable', 'route_unavailable', 'metadata_unavailable', 'price_changed',
  'authentication', 'credentials_unavailable', 'billing_review', 'rate_limited', 'eligibility', 'capability_unavailable', 'credit_exhausted', 'unsupported_route', 'provider_error',
  'connection_lost', 'incomplete_stream', 'local_unavailable', 'local_model_unloaded', 'local_loading_forbidden', 'not_configured', 'codex_disconnected', 'input_limit', 'output_limit', 'continuation_mismatch']);

export type ReviewRouteBinding = { model: string; local?: Pick<LocalModelConfiguration, 'baseUrl' | 'model'> };
export function reviewRouteBinding(model: string, local?: Pick<LocalModelConfiguration, 'baseUrl' | 'model'>): ReviewRouteBinding {
  return { model, ...(isLocalModel(model) && local ? { local: { baseUrl: local.baseUrl, model: local.model } } : {}) };
}
export function reviewRoutesDiffer(previous: ReviewRouteBinding, next: ReviewRouteBinding) {
  return previous.model !== next.model || Boolean(previous.local && next.local &&
    (previous.local.baseUrl !== next.local.baseUrl || previous.local.model !== next.local.model));
}
export function reviewRouteChanged(task: Task, selected: ReviewRouteBinding, lastModel?: ModelAttempt) {
  const saved = task.continuation as { reviewRoute?: ReviewRouteBinding; messages?: { local?: ReviewRouteBinding['local'] }[] } | null;
  const local = saved?.reviewRoute?.local ?? lastModel?.route?.local ?? saved?.messages?.findLast(message => message.local)?.local;
  return reviewRoutesDiffer(reviewRouteBinding(task.model, local), selected);
}

/** Only model-route blocks can resume automatically; questions and other work blocks retain their authority. */
export function canFollowReviewModel(task: Task, lastModel?: ModelAttempt) {
  if (task.status === 'ready') return true;
  const saved = task.continuation as { stage?: string; blocked?: boolean; ownerQuestion?: string } | null;
  return task.status === 'waiting' && saved?.stage === 'model' && saved.blocked && !saved.ownerQuestion &&
    (Boolean(lastModel?.failure && routeFailures.has(lastModel.failure.code)) || lastModel?.status === 'limited' ||
      lastModel?.error === 'The model connection failed. Partial output and known usage are retained.');
}

export function reviewModelContinuation(task: Task, selected: ReviewRouteBinding, operations: { operationId: string; adapter: string; outcome: string }[]) {
  const saved = task.continuation as { coordinationCursor?: number } | null;
  return { version: 1, step: randomUUID(), stage: 'model', reviewRoute: selected,
    ...(saved?.coordinationCursor === undefined ? {} : { coordinationCursor: saved.coordinationCursor }),
    messages: [{ role: 'user', content: JSON.stringify({ memoryReviewRouteChanged: { previous: task.model, selected: selected.model },
      retainedOperations: operations }) }] };
}
