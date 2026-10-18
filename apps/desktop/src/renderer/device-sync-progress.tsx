import type { SyncProgress, SyncTransfer } from '../../../../packages/protocol/src/devices.ts';
import { Icon } from './design-system/components.tsx';

export function transferBytes(value: number) {
  if (value < 1024) return `${value} B`;
  const unit = value < 1024 ** 2 ? 1024 : value < 1024 ** 3 ? 1024 ** 2 : 1024 ** 3;
  return `${(value / unit).toFixed(1)} ${unit === 1024 ? 'KB' : unit === 1024 ** 2 ? 'MB' : 'GB'}`;
}
function Transfer({ value, direction, peer }: { value: SyncTransfer; direction: 'incoming' | 'outgoing'; peer: string }) {
  const incoming = direction === 'incoming', done = value.phase === 'complete', failed = value.phase === 'error';
  const label = incoming ? done ? 'Received' : 'Receiving' : done ? 'Sent' : 'Sending';
  const stages: Record<SyncTransfer['phase'], string> = { checking: 'Checking for changes', preparing: 'Preparing knowledge', snapshot: 'Transferring memories',
    'checking-files': 'Checking which files are missing', files: 'Transferring attachments', verifying: incoming ? 'Verifying files' : 'Waiting for file verification',
    applying: incoming ? 'Applying knowledge' : 'Other PC is applying knowledge', complete: value.bytes ? 'Sync complete' : 'Up to date', error: 'Transfer interrupted' };
  const measured = value.totalKnown || value.phase === 'snapshot';
  const total = measured ? value.totalBytes : undefined;
  const maximum = total === undefined ? undefined : Math.max(1, total);
  const current = total === undefined ? undefined : done && !total ? 1 : Math.min(value.bytes, maximum!);
  return <div className="device-sync-transfer" data-direction={direction} data-phase={value.phase}>
    <div className="device-sync-heading"><span><Icon name={done ? 'check' : failed ? 'alert' : 'arrow'} />{label}</span>
      <span className="device-sync-bytes">{transferBytes(value.bytes)}{total === undefined ? '' : ` / ${transferBytes(total)}`}</span></div>
    <progress aria-label={`${incoming ? 'Receive from' : 'Send to'} ${peer}`} max={maximum} value={current} />
    <span className="device-sync-stage">{value.error ?? stages[value.phase]}{!value.totalKnown && value.phase === 'snapshot' ? '. Files total follows.' : ''}</span>
  </div>;
}
export function DeviceSyncProgress({ progress, peer }: { progress?: SyncProgress; peer: string }) {
  if (!progress?.incoming && !progress?.outgoing) return null;
  return <div className="device-sync-progress" aria-label={`Sync progress with ${peer}`}>
    {progress?.outgoing && <Transfer value={progress.outgoing} direction="outgoing" peer={peer} />}
    {progress?.incoming && <Transfer value={progress.incoming} direction="incoming" peer={peer} />}
  </div>;
}
