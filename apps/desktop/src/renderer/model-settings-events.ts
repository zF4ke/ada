const modelSettingsChangedEvent = 'ada:model-settings-changed';

export function notifyModelSettingsChanged() {
  window.dispatchEvent(new Event(modelSettingsChangedEvent));
}

export function onModelSettingsChanged(refresh: () => void): () => void {
  window.addEventListener(modelSettingsChangedEvent, refresh);
  return () => window.removeEventListener(modelSettingsChangedEvent, refresh);
}
