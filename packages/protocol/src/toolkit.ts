export type ToolkitManifest = {
  format: 1; id: string; version: string; name: string; purpose: string;
  entry: string; files: string[]; initialState: unknown; stateSchema: Record<string, unknown>;
  actions: { name: string; description: string; input: Record<string, unknown>; output: Record<string, unknown> }[];
  checks: { name: string; action: string; input: unknown; state: unknown; expected: ToolkitResponse }[];
};
export type ToolkitResponse = { state: unknown; result: unknown; events: { type: string; value: unknown }[] };
export type ToolkitRelease = { id: string; application: string; version: string; taskId: string; recordId: string; revisionId: string; createdAt: string };
export type ToolkitState = { application: string; releaseId: string; revision: number; state: unknown };
export type ToolkitBundle = { manifest: ToolkitManifest; files: { path: string; text: string }[] };
