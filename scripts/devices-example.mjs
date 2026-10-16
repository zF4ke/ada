import { readFileSync } from 'node:fs';
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
// Example data for documentation captures, never used by the application.
export const devicesExample = {
  local: { id: 'desktop', name: 'Desktop', host: '100.64.0.10', port: 43127, role: 'client-server', version },
  enabled: true, listening: true, tailscale: true,
  knowledge: { records: 1284, revisions: 3192, assets: 87, assetBytes: 182 * 1024 ** 2, sequence: 12 },
  database: { mainBytes: 1073741824, walBytes: 268435456, sharedMemoryBytes: 32768, totalBytes: 1342210048 },
  peers: [
    { id: 'laptop', name: 'Laptop', host: '100.64.0.11', port: 43127, role: 'client-server', version, enabled: true, intervalSeconds: 60, state: 'ready', lastSynced: new Date().toISOString(), knowledge: { records: 1284, revisions: 3192, assets: 87, assetBytes: 182 * 1024 ** 2, sequence: 12 } },
    { id: 'office', name: 'Office PC', host: '100.64.0.12', port: 43127, role: 'server', version, enabled: true, intervalSeconds: 300, state: 'offline', lastSynced: new Date(Date.now() - 86400000).toISOString(), knowledge: { records: 1260, revisions: 3130, assets: 84, assetBytes: 176 * 1024 ** 2, sequence: 10 } },
  ],
  discovered: [], conflicts: [],
};
export const managementExample = { clientAtLogin: false, serverAtLogin: true, components: { client: true, server: true }, serverRunning: true, dataDirectory: 'C:\\Users\\Owner\\AppData\\Local\\Ada', version };
