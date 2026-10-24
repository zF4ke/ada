import { contextBridge, ipcRenderer } from 'electron';
import { exposeThemeBridge } from './theme-preload.ts';
exposeThemeBridge();
import type { ToolkitCommand } from '../../../packages/protocol/src/toolkit.ts';
contextBridge.exposeInMainWorld('adaPanel', {
  state: () => ipcRenderer.invoke('ada:pinned-state'),
  close: () => ipcRenderer.invoke('ada:pinned-close'),
  setAlwaysOnTop: (value: boolean) => ipcRenderer.invoke('ada:pinned-top', value),
  runToolkit: (command: ToolkitCommand) => ipcRenderer.invoke('ada:pinned-action', command),
  navigate: () => ipcRenderer.invoke('ada:pinned-tasks'),
  toolkitView: (application: string, release: string) => ipcRenderer.invoke('ada:toolkit-view', application, release),
  closeToolkitView: (url: string) => ipcRenderer.invoke('ada:toolkit-view-close', url),
  subscribe: (listener: () => void) => {
    ipcRenderer.on('ada:pinned-change', listener);
    return () => ipcRenderer.removeListener('ada:pinned-change', listener);
  },
});
