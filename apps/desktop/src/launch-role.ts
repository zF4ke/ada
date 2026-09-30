export type DesktopLaunchRole = 'client' | 'manager' | 'server-start';
export const desktopRole = (arguments_: readonly string[], clientInstalled: boolean): DesktopLaunchRole => arguments_.includes('--ada-server-start') ? 'server-start'
  : arguments_.includes('--ada-server-manager') || !clientInstalled ? 'manager' : 'client';
export const roleArguments = (role: DesktopLaunchRole) => role === 'manager' ? ['--ada-server-manager'] : role === 'server-start' ? ['--ada-server-start'] : [];
export const roleStatus = (role: DesktopLaunchRole) => role === 'client' ? 'desktop' : role;
