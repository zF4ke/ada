import { Icon } from './design-system/components.tsx';

export function ConnectionStatus({ connected }: { connected: boolean }) {
  return <span className="connection-status" data-connected={connected}>{connected && <Icon name="check" />}{connected ? 'Connected' : 'Not connected'}</span>;
}
