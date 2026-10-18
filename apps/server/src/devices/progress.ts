import type { SyncProgress, SyncTransfer } from '../../../../packages/protocol/src/devices.ts';

export const activeTransfer = (value?: SyncTransfer) => Boolean(value && !['complete', 'error'].includes(value.phase));
export const syncId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
type Direction = keyof SyncProgress;

/** Byte counters belong to local streams. Peer receipts supply stage and planned totals only. */
export class TransferProgress {
  private peers = new Map<string, SyncProgress>();
  begin(peer: string, direction: Direction, id: string) {
    const progress = this.peers.get(peer) ?? {};
    if (progress[direction]?.id !== id) progress[direction] = { id, phase: 'checking', bytes: 0, totalKnown: false,
      startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.peers.set(peer, progress);
    return progress[direction]!;
  }
  update(peer: string, direction: Direction, id: string, changes: Partial<Pick<SyncTransfer, 'phase' | 'totalBytes' | 'totalKnown' | 'error'>>) {
    const value = this.peers.get(peer)?.[direction];
    if (value?.id !== id || !activeTransfer(value)) return;
    Object.assign(value, changes, { updatedAt: new Date().toISOString() });
  }
  add(peer: string, direction: Direction, id: string, count: number) {
    const value = this.peers.get(peer)?.[direction];
    if (value?.id !== id || !activeTransfer(value)) return;
    value.bytes += count; value.updatedAt = new Date().toISOString();
  }
  read(peer: string): SyncProgress | undefined {
    const progress = this.peers.get(peer);
    if (!progress) return;
    for (const value of Object.values(progress)) if (activeTransfer(value) && Date.now() - Date.parse(value.startedAt) > 10 * 60_000)
      Object.assign(value, { phase: 'error', error: 'The transfer timed out. Ada will retry.', updatedAt: new Date().toISOString() });
    return structuredClone(progress);
  }
}
