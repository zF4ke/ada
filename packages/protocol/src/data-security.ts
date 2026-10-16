export type DataSecurityState = { phase: 'legacy' | 'pending' | 'migrating' | 'encrypted' | 'needs-recovery'; recoveryAvailable: boolean; error?: string };
export type DataSecurityCommand = { action: 'enable' | 'recover' | 'change-password'; password: string; currentPassword?: string };
