import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('adaSetup', {
  components: () => ipcRenderer.invoke('setup:components'),
  sourceOpen: () => ipcRenderer.invoke('setup:source-open'),
  reviewOpen: () => ipcRenderer.invoke('setup:review-open'),
  reviewChoice: (mode: 'replace') => ipcRenderer.invoke('setup:review-choice', mode),
  preparePlugins: () => ipcRenderer.invoke('setup:plugin-prepare'),
  pluginPreparation: () => ipcRenderer.invoke('setup:plugin-status'),
  cancelPluginPreparation: () => ipcRenderer.invoke('setup:plugin-cancel'),
  reviewPluginPreparation: () => ipcRenderer.invoke('setup:plugin-review'),
  merge: () => ipcRenderer.invoke('setup:merge'),
  mergeStatus: () => ipcRenderer.invoke('setup:merge-status'),
  mergeOpen: () => ipcRenderer.invoke('setup:merge-open'),
  mergeStop: () => ipcRenderer.invoke('setup:merge-stop'),
  personalSource: (input?: import('../../../../packages/protocol/src/personal-source.ts').PersonalSourceCommand) => ipcRenderer.invoke('setup:personal-source', input),
  createForkPage: () => ipcRenderer.invoke('setup:create-fork-page'),
  install: (components: { client: boolean; server: boolean }, mode: 'preserve' | 'replace') => ipcRenderer.invoke('setup:install', components, mode),
  open: () => ipcRenderer.invoke('setup:open'),
  close: () => ipcRenderer.invoke('setup:close'),
  minimize: () => ipcRenderer.invoke('setup:minimize'),
  onProgress: (callback: (progress: { percent: number; label: string }) => void) => {
    ipcRenderer.on('setup:progress', (_event, value) => callback(value));
  },
  onMergeProgress: (callback: (progress: import('./merge-progress.ts').MergePreparationProgress) => void) => {
    ipcRenderer.on('setup:merge-progress', (_event, value) => callback(value));
  },
});
