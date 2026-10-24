declare module 'ada:compiled-plugin-contributions' {
  export const availableCompiledRefs: import('../../../packages/protocol/src/plugins.ts').PluginRef[];
  export const compiledPlugins: {
    reference: import('../../../packages/protocol/src/plugins.ts').PluginRef;
    styles: string[];
    load: () => Promise<{ default: import('react').ComponentType<import('./renderer/plugin-host.tsx').PluginSettingsProps> }>;
  }[];
}
