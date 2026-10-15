export type ExternalProjectDefinition = {
  id: string; name: string; purpose: string; sourceRoot: string | null;
  launcher: { executable: string; arguments: string[]; cwd: string } | null;
  capabilities: string[]; documentation: string[];
};
export type ExternalProject = ExternalProjectDefinition & {
  icon?: string;
  kind: 'external-project'; host: string;
  sourceStatus: 'available' | 'missing'; launchStatus: 'available' | 'missing';
};
export type ExternalProjectAction = { id: string; action: 'launch' | 'open-source' };
export type ExternalProjectResult = { status: 'launched' | 'opened'; path: string; pid?: number };
export function parseExternalProjectAction(value: unknown): ExternalProjectAction {
  const action = value as ExternalProjectAction | null;
  if (!action || typeof action !== 'object' || Object.keys(action).some(key => !['id', 'action'].includes(key)) ||
    typeof action.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(action.id) || !['launch', 'open-source'].includes(action.action)) throw new Error('Choose a registered project and an available action.');
  return { id: action.id, action: action.action };
}
