const modelSettingsChangedEvent = 'ada:model-settings-changed';
const openModelSettingsEvent = 'ada:open-model-settings';

export function openModelSettings() { window.dispatchEvent(new Event(openModelSettingsEvent)); }
export function onOpenModelSettings(open: () => void): () => void {
  window.addEventListener(openModelSettingsEvent, open);
  return () => window.removeEventListener(openModelSettingsEvent, open);
}

export function notifyModelSettingsChanged() {
  window.dispatchEvent(new Event(modelSettingsChangedEvent));
}

export function onModelSettingsChanged(refresh: () => void): () => void {
  window.addEventListener(modelSettingsChangedEvent, refresh);
  return () => window.removeEventListener(modelSettingsChangedEvent, refresh);
}
