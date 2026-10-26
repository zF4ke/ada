export { Dialog } from '../../../apps/desktop/src/renderer/design-system/dialog.tsx';
export { InlineNotice, TextButton } from '../../../apps/desktop/src/renderer/design-system/components.tsx';
export { ConnectionStatus } from '../../../apps/desktop/src/renderer/connection-status.tsx';
export function openExternalLink(url: string): Promise<void> { return window.ada.openExternalLink(url); }
