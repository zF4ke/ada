import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopState } from '../../../packages/protocol/src/index.ts';

const bridge: DesktopBridge = {
  state: () => ipcRenderer.invoke('ada:state'),
  saveDraft: content => ipcRenderer.invoke('ada:draft', content),
  submit: (content, targetTaskId) => ipcRenderer.invoke('ada:submit', content, targetTaskId),
  targetTask: id => ipcRenderer.invoke('ada:target-task', id),
  retryInput: id => ipcRenderer.invoke('ada:retry-input', id),
  inspectInput: id => ipcRenderer.invoke('ada:inspect-input', id),
  indexStatus: () => ipcRenderer.invoke('ada:index-status'),
  retryIndex: () => ipcRenderer.invoke('ada:index-retry'),
  dismissInput: id => ipcRenderer.invoke('ada:dismiss-input', id),
  restoreInputs: () => ipcRenderer.invoke('ada:restore-inputs'),
  retry: () => ipcRenderer.invoke('ada:retry'),
  hide: () => ipcRenderer.invoke('ada:hide'),
  fitContent: (height, reducedMotion) => ipcRenderer.invoke('ada:fit', height, reducedMotion),
  models: refresh => ipcRenderer.invoke('ada:models', refresh),
  configureModels: configuration => ipcRenderer.invoke('ada:model-configure', configuration),
  connectOpenRouter: key => ipcRenderer.invoke('ada:model-key', key),
  testModel: id => ipcRenderer.invoke('ada:model-test', id),
  modelAttempt: id => ipcRenderer.invoke('ada:model-attempt', id),
  cancelModel: id => ipcRenderer.invoke('ada:model-cancel', id),
  controlTask: (id, revision, kind) => ipcRenderer.invoke('ada:task-control', id, revision, kind),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, state: DesktopState) => listener(state);
    ipcRenderer.on('ada:state-change', receive);
    return () => ipcRenderer.removeListener('ada:state-change', receive);
  },
};
contextBridge.exposeInMainWorld('ada', bridge);
