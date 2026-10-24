import { contextBridge, ipcRenderer } from 'electron';
import { exposeThemeBridge } from './theme-preload.ts';
exposeThemeBridge();
contextBridge.exposeInMainWorld('adaArtifact', {
  read: () => ipcRenderer.invoke('ada:artifact-data'),
  openRelated: (path: string) => ipcRenderer.invoke('ada:artifact-open-related', path),
  openExternalLink: (url: string) => ipcRenderer.invoke('ada:artifact-external-link', url),
  close: () => ipcRenderer.invoke('ada:artifact-close'),
  save: () => ipcRenderer.invoke('ada:artifact-save'),
  setAlwaysOnTop: (value: boolean) => ipcRenderer.invoke('ada:artifact-top', value),
  subscribe: (listener: () => void) => { ipcRenderer.on('ada:artifact-change', listener); return () => ipcRenderer.removeListener('ada:artifact-change', listener); },
});
