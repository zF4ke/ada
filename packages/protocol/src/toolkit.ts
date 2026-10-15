export type ToolkitManifest = {
  format: 1; id: string; version: string; name: string; purpose: string;
  entry: string; files: string[]; initialState: unknown; stateSchema: Record<string, unknown>;
  view?: { entry: string };
  actions: { name: string; description: string; input: Record<string, unknown>; output: Record<string, unknown> }[];
  checks: { name: string; action: string; input: unknown; state: unknown; expected: ToolkitResponse }[];
};
export type ToolkitResponse = { state: unknown; result: unknown; events: { type: string; value: unknown }[] };
export type ToolkitRelease = { id: string; application: string; version: string; taskId: string; recordId: string; revisionId: string; createdAt: string };
export type ToolkitState = { application: string; releaseId: string; revision: number; state: unknown };
export type ToolkitAction = { application: string; releaseId: string; expectedRevision: number; action: string; input: unknown };
export type ToolkitApplication = ToolkitState & { name: string; purpose: string; version: string; actions: ToolkitManifest['actions']; stateSchema: Record<string, unknown>; hasView?: boolean };
export type ToolkitCommand = { commandId: string; action: ToolkitAction };
export function parseToolkitCommand(value: unknown): ToolkitCommand {
  const command = value as ToolkitCommand | null, action = command?.action;
  const id = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  const name = (value: unknown) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
  if (!command || !id(command.commandId) || !action || !name(action.application) || !name(action.action) || !id(action.releaseId) || !Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 1 || !('input' in action) || JSON.stringify(command).length > 300_000) throw new Error('Invalid application action.');
  return { commandId: command.commandId, action: { application: action.application, releaseId: action.releaseId, expectedRevision: action.expectedRevision, action: action.action, input: action.input } };
}
export type ToolkitBundle = { manifest: ToolkitManifest; files: { path: string; text: string }[] };

export type AppsEntry = ToolkitApplication | import("./external-projects.ts").ExternalProject;
