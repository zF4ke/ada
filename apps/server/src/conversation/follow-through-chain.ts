import type { FollowThroughHandling } from './store.ts';

export function followThroughChain(handling: FollowThroughHandling, taskId: string) {
  const entries = Object.entries(handling.followThrough ?? {});
  const visited = new Set<string>();
  let rootId = taskId;
  while (!visited.has(rootId)) {
    visited.add(rootId);
    const parent = entries.find(([, value]) => value.continuationTaskId === rootId);
    if (!parent) break;
    rootId = parent[0];
  }
  const requests = entries.flatMap(([previousTaskId, value]) => value.continuationRequest && value.continuationTaskId
    ? [{ previousTaskId, taskId: value.continuationTaskId, ...value.continuationRequest }] : []);
  return { rootId, requests };
}
