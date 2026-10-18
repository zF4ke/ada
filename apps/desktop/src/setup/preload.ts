import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('adaSetup', {
  components: () => ipcRenderer.invoke('setup:components'),
  merge: () => ipcRenderer.invoke('setup:merge'),
  personalSource: (input?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceCommand) => ipcRenderer.invoke('setup:personal-source', input),
  createForkPage: () => ipcRenderer.invoke('setup:create-fork-page'),
  install: (components: { client: boolean; server: boolean }, mode: 'preserve' | 'replace') => ipcRenderer.invoke('setup:install', components, mode),
  open: () => ipcRenderer.invoke('setup:open'),
  close: () => ipcRenderer.invoke('setup:close'),
  minimize: () => ipcRenderer.invoke('setup:minimize'),
  onProgress: (callback: (progress: { percent: number; label: string }) => void) => {
    ipcRenderer.on('setup:progress', (_event, value) => callback(value));
  },
});
