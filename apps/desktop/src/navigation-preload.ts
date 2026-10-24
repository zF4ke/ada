import { contextBridge, ipcRenderer } from 'electron';
import { exposeThemeBridge } from './theme-preload.ts';
exposeThemeBridge();
import type { NavigationBridge, NavigationState } from '../../../packages/protocol/src/navigation.ts';

const bridge: NavigationBridge = {
  state: () => ipcRenderer.invoke('ada:navigation-state'),
  select: destination => ipcRenderer.invoke('ada:navigate', destination),
  shortcut: action => ipcRenderer.invoke('ada:shortcut', action),
  focusMain: () => ipcRenderer.invoke('ada:navigation-focus-main'),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, state: NavigationState) => listener(state);
    ipcRenderer.on('ada:navigation-change', receive);
    return () => ipcRenderer.removeListener('ada:navigation-change', receive);
  },
};
contextBridge.exposeInMainWorld('adaNavigation', bridge);
