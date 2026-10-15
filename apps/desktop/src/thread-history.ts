import { ipcMain } from 'electron';
import type { ThreadHistoryRequest } from '../../../packages/protocol/src/thread-history.ts';

export function registerThreadHistory(guard: (event: Electron.IpcMainInvokeEvent) => void,
  request: (path: string, payload?: unknown) => Promise<unknown>) {
  ipcMain.handle('ada:recent-threads', (event, provider: string, cursor?: string) => {
    guard(event); return request(`?${new URLSearchParams({ provider, ...(cursor ? { cursor } : {}) })}`);
  });
  ipcMain.handle('ada:preview-thread', (event, input: ThreadHistoryRequest) => {
    guard(event); return request(`/preview?${new URLSearchParams({ provider: input.provider, id: input.id, cursor: String(input.cursor ?? 0) })}`);
  });
  ipcMain.handle('ada:import-thread', (event, input: ThreadHistoryRequest) => { guard(event); return request('/import', input); });
}
