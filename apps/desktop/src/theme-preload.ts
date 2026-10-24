import { contextBridge, ipcRenderer } from 'electron';
import type { ThemeBridge, ThemeState } from '../../../packages/protocol/src/theme.ts';

export function exposeThemeBridge() {
  const bridge: ThemeBridge = {
    current: () => ipcRenderer.invoke('ada:theme-current'),
    subscribe: listener => {
      const receive = (_event: Electron.IpcRendererEvent, state: ThemeState) => listener(state);
      ipcRenderer.on('ada:theme-change', receive);
      return () => ipcRenderer.removeListener('ada:theme-change', receive);
    },
  };
  contextBridge.exposeInMainWorld('adaTheme', bridge);
}
