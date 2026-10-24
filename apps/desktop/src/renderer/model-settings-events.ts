const modelSettingsChangedEvent = 'ada:model-settings-changed';
const openModelSettingsEvent = 'ada:open-model-settings';
const openPluginSettingsEvent = 'ada:open-plugin-settings';

export function openPluginSettings() { window.dispatchEvent(new Event(openPluginSettingsEvent)); }
export function onOpenPluginSettings(open: () => void): () => void {
  window.addEventListener(openPluginSettingsEvent, open);
  return () => window.removeEventListener(openPluginSettingsEvent, open);
}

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
