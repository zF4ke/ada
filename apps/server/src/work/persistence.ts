import type { WorkStore } from './store.ts';

export type WorkMethod = keyof WorkStore;
export type WorkRequest = { [K in WorkMethod]: { method: K; args: Parameters<WorkStore[K]> } }[WorkMethod];
export type WorkResult<K extends WorkMethod> = ReturnType<WorkStore[K]>;

/** These messages stay between the coordinator and its private persistence worker. */
export function executeWork(store: WorkStore, request: WorkRequest): unknown {
  return Reflect.apply(store[request.method], store, request.args);
}
