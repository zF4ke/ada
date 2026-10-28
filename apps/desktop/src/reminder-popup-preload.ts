import { contextBridge, ipcRenderer } from 'electron';
import { exposeThemeBridge } from './theme-preload.ts';
import type { ReminderCard, ReminderPopupBridge } from '../../../packages/protocol/src/reminder-popup.ts';
exposeThemeBridge();

const bridge: ReminderPopupBridge = {
  cards: () => ipcRenderer.invoke('ada:reminder-popup-cards'),
  open: id => ipcRenderer.invoke('ada:reminder-popup-open', id),
  dismiss: id => ipcRenderer.invoke('ada:reminder-popup-dismiss', id),
  resize: height => ipcRenderer.invoke('ada:reminder-popup-resize', height),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, cards: ReminderCard[]) => listener(cards);
    ipcRenderer.on('ada:reminder-popup-change', receive);
    return () => ipcRenderer.removeListener('ada:reminder-popup-change', receive);
  },
};
contextBridge.exposeInMainWorld('adaReminders', bridge);
