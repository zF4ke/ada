import type { ReactNode, JSX } from 'react';
export { InlineNotice, TextButton } from '../../../apps/desktop/src/renderer/design-system/components.tsx';
export { ConnectionStatus } from '../../../apps/desktop/src/renderer/connection-status.tsx';
export function Dialog(props: { title: string; children: ReactNode; onClose(): void; closeDisabled?: boolean; size?: 'standard' | 'wide' }): JSX.Element;
export function openExternalLink(url: string): Promise<void>;
