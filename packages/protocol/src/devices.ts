export type DeviceRole = 'client-server' | 'server' | 'client';
export type DeviceIdentity = { id: string; name: string; host: string; port: number; role: DeviceRole; version: string };
export type KnowledgeCounts = { records: number; revisions: number; assets: number; assetBytes: number; sequence: number };
export type DatabaseUsage = { mainBytes: number; walBytes: number; sharedMemoryBytes: number; totalBytes: number };
export type SyncTransfer = { id: string; phase: 'checking' | 'preparing' | 'snapshot' | 'checking-files' | 'files' | 'verifying' | 'applying' | 'complete' | 'error';
  bytes: number; totalBytes?: number; totalKnown: boolean; startedAt: string; updatedAt: string; error?: string };
export type SyncProgress = { incoming?: SyncTransfer; outgoing?: SyncTransfer };
export type SyncPeer = DeviceIdentity & { enabled: boolean; intervalSeconds: number; state: 'offline' | 'ready' | 'syncing' | 'paused' | 'error';
  lastSeen?: string; lastSynced?: string; nextSync?: string; error?: string; knowledge?: KnowledgeCounts; received?: number; progress?: SyncProgress };
export type DiscoveredDevice = { name: string; host: string; online: boolean; os: string };
export type SyncConflict = { recordId: string; label: string; revisions: { revisionId: string; label: string; recordedAt: string }[] };
export type DevicesState = { local: DeviceIdentity; enabled: boolean; listening: boolean; error?: string; tailscale: boolean;
  knowledge: KnowledgeCounts; database: DatabaseUsage | null; peers: SyncPeer[]; discovered: DiscoveredDevice[]; conflicts: SyncConflict[] };
export type DevicesCommand = { action: 'refresh' } | { action: 'enable'; enabled: boolean } | { action: 'invite' } | { action: 'pair'; code: string } |
  { action: 'configure'; id: string; enabled: boolean; intervalSeconds: number } | { action: 'sync'; id?: string; ids?: string[] } |
  { action: 'remove'; id: string } | { action: 'resolve'; recordId: string; revisionId: string };

export type ManagementSettings = { clientAtLogin: boolean; serverAtLogin: boolean };
export type HomeTransferAction = 'export' | 'import' | 'cancel';
export type HomeTransferResult = { message: string; bundle?: string; tasks?: number; records?: number; credentials?: string[] };
export type ManagementState = ManagementSettings & { components: { client: boolean; server: boolean }; dataDirectory: string; version: string; serverRunning: boolean;
  encryptedHome?: boolean;
  homeTransfer?: { direction: 'incoming' | 'outgoing'; phase: string } };
