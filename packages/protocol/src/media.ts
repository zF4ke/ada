export type MediaSettings = {
  enabled: boolean;
  endpoint: string;
  imageModel: string;
  transcriptionModel: string;
  speechModel: string;
  voice: string;
};
export type MediaSettingsInput = { settings: MediaSettings; apiKey?: string };
export type MediaState = {
  settings: MediaSettings;
  keyConfigured: boolean;
  credentialSource: 'stored' | 'environment' | null;
  capabilities: { imageGeneration: boolean; imageEditing: boolean; transcription: boolean; speech: boolean };
  availability: 'configured' | 'not-configured';
  qualification: 'not-live-tested';
  error?: string;
};
export type MediaProgress = { phase: 'submitting' | 'receiving' | 'verifying' | 'saved'; operation: string; bytes?: number };
