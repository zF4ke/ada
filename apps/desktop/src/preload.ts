import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopState } from '../../../packages/protocol/src/index.ts';

const bridge: DesktopBridge = {
  state: () => ipcRenderer.invoke('ada:state'),
  saveDraft: content => ipcRenderer.invoke('ada:draft', content),
  submit: content => ipcRenderer.invoke('ada:submit', content),
  retry: () => ipcRenderer.invoke('ada:retry'),
  hide: () => ipcRenderer.invoke('ada:hide'),
  fitContent: (height, reducedMotion) => ipcRenderer.invoke('ada:fit', height, reducedMotion),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, state: DesktopState) => listener(state);
    ipcRenderer.on('ada:state-change', receive);
    return () => ipcRenderer.removeListener('ada:state-change', receive);
  },
};
contextBridge.exposeInMainWorld('ada', bridge);
