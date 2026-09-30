import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('adaSetup', {
  components: () => ipcRenderer.invoke('setup:components'),
  install: (components: { client: boolean; server: boolean }) => ipcRenderer.invoke('setup:install', components),
  open: () => ipcRenderer.invoke('setup:open'),
  close: () => ipcRenderer.invoke('setup:close'),
  minimize: () => ipcRenderer.invoke('setup:minimize'),
  onProgress: (callback: (progress: { percent: number; label: string }) => void) => {
    ipcRenderer.on('setup:progress', (_event, value) => callback(value));
  },
});
