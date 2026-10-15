import { ipcMain } from 'electron';
import type { ThreadHistoryRequest, ThreadHistoryListOptions, ThreadHistorySearchRequest } from '../../../packages/protocol/src/thread-history.ts';

export function registerThreadHistory(guard: (event: Electron.IpcMainInvokeEvent) => void,
  request: (path: string, payload?: unknown) => Promise<unknown>) {
  ipcMain.handle('ada:recent-threads', (event, provider: string, cursor?: string, options?: ThreadHistoryListOptions) => {
    guard(event); return request(`?${new URLSearchParams({ provider, ...(cursor ? { cursor } : {}),
      ...(options?.allHistory !== undefined ? { allHistory: String(options.allHistory) } : {}), ...(options?.since ? { since: options.since } : {}) })}`);
  });
  ipcMain.handle('ada:search-threads', (event, input: ThreadHistorySearchRequest) => {
    guard(event); return request(`/search?${new URLSearchParams({ provider: input.provider, query: input.query,
      ...(input.cursor ? { cursor: input.cursor } : {}), ...(input.allHistory !== undefined ? { allHistory: String(input.allHistory) } : {}), ...(input.since ? { since: input.since } : {}) })}`);
  });
  ipcMain.handle('ada:preview-thread', (event, input: ThreadHistoryRequest) => {
    guard(event); return request(`/preview?${new URLSearchParams({ provider: input.provider, id: input.id, cursor: String(input.cursor ?? 0) })}`);
  });
  ipcMain.handle('ada:import-thread', (event, input: ThreadHistoryRequest) => { guard(event); return request('/import', input); });
}
