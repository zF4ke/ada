import type { Resource } from './work.ts';

export type PluginRef = { id: string; version: string; digest: string };
export type PluginFile = { path: string; sha256: string; bytes: number };
export type PluginSchema = Record<string, unknown>;
export type PluginStateSchema = { schemaId: string; schema: PluginSchema };
export type PluginStateSlot = PluginStateSchema & { slot: string; compatible?: PluginStateSchema[] };
export type PluginTool = {
  id: string; aliases?: string[]; description: string; input: PluginSchema; output?: PluginSchema;
  family: { id: string; description: string }; guidance?: string[]; grants: string[];
  resources: Resource[]; prepare?: string; handler: string; recovery?: string;
  standalone: boolean; effect: 'read' | 'write' | 'import'; retry: 'safe' | 'inspect-before-retry'; progressLabel: string;
};
export type PluginAction = { id: string; input: PluginSchema; output?: PluginSchema; handler: string; grants: string[]; effect: 'read' | 'write' | 'credential'; cleanup?: boolean; purpose?: 'state' | 'configure' | 'connect' | 'disconnect' | 'external' };
export type PluginSettingField = { id: string; label: string; type: 'text' | 'secret' | 'boolean' | 'number' | 'select'; description?: string; options?: { value: string; label: string }[] };
export type PluginSettings = { id: string; title: string; description?: string; icon?: string; fields: PluginSettingField[]; stateAction: string; actions: { id: string; label: string; description?: string; fields?: string[]; confirm?: string }[] };
export type PluginTheme = { id: string; name: string; appearance: 'dark' | 'light'; tokens: Record<string, string>; assets?: string[] };
export type PluginView = { id: string; title: string; path: string; actions: string[]; kind: 'sandbox' | 'compiled'; slot?: 'settings' | 'navigation'; brand?: { label: string; icon: string; color?: string } };
export type PluginPatch = { id: string; path: string; kind?: 'diff' | 'overlay'; inputs: { path: string; sha256: string | null }[]; outputs?: { path: string; sha256: string | null }[]; after?: string[]; integrates?: string[] };
export type PluginManifest = {
  format: 1; id: string; name: string; description: string; version: string; license: string; author?: string; enabledByDefault?: boolean;
  engines: { ada: string; pluginApi: string }; hosts: ('server' | 'desktop')[];
  entries?: { server?: string; desktop?: string; desktopStyles?: string[] }; state?: PluginStateSlot[]; dependencies: Record<string, string>; conflicts: string[]; after: string[];
  grants: string[]; network?: { origins: string[]; credentialEndpoints?: string[] }; externalLinks?: string[]; importNamespaces?: string[]; credentials?: { slot: string; legacyFile?: string; disabledFile?: string; secretFields?: string[] }[]; files: PluginFile[];
  contributes: { tools?: PluginTool[]; actions?: PluginAction[]; settings?: PluginSettings[]; themes?: PluginTheme[]; views?: PluginView[];
    guidance?: { id: string; description: string; path: string; tools: string[] }[];
    skills?: { id: string; description: string; path: string }[];
    hooks?: { id: string; event: 'activate' | 'deactivate' | 'task-start' | 'task-stop'; handler: string }[]; patches?: PluginPatch[];
    legacyRoutes?: { path: string; stateAction: string; actionField: string; actions: Record<string, string> }[] };
};
export type PluginOrigin = { kind: 'local'; path: string } | { kind: 'archive'; path?: string; url?: string; digest: string }
  | { kind: 'git'; url: string; commit: string; selector?: string; subdirectory?: string } | { kind: 'catalog'; catalog: string; artifact: string; digest: string } | { kind: 'bundled'; release: string };
export type PluginReceipt = { format: 1; package: PluginRef; manifestDigest: string; origin: PluginOrigin; acquiredAt: string; removedAt?: string };
export type PluginSelection = { package: PluginRef; enabled: boolean; grants: string[]; grantRevision: number };
export type BuildComposition = { format: 1; upstream: { commit: string; sourceHash: string }; packages: PluginRef[]; compiledInputs?: PluginRef[]; order: string[];
  patches: { package: PluginRef; patch: PluginPatch }[]; dependencyLockDigest: string; generatedSourceDigest: string;
  pluginApi: 1; clientContract: string; serverContract: string; digest: string };
export type RuntimePluginSelection = { format: 1; generation: number; releaseDigest: string; buildCompositionDigest: string | null; packages: PluginSelection[]; uninstalled?: PluginRef[]; updatedAt: string };
export type PluginBinding = { package: PluginRef; generation: number; grantRevision: number; releaseDigest: string; toolId?: string; processId?: string };
export type PluginPreparedBuild = { proposalId: string; release: { id: string; hash: string }; compositionDigest: string; packagePath: string; handoffId: string; namespace: 'plugins' | 'desktop-plugins' };
export type PluginPendingChange = { id: string; expectedGeneration: number; kind: 'runtime' | 'build'; desired: PluginSelection[]; removals?: PluginRef[]; status: 'preparing' | 'ready' | 'blocked'; cancellationRequested?: boolean; prepared?: PluginPreparedBuild; error?: string; createdAt: string };
export type PluginState = { format: 1; active: RuntimePluginSelection; previous: RuntimePluginSelection | null; pending: PluginPendingChange | null };
export type PluginResolution = { packages: { reference: PluginRef; manifest: PluginManifest }[]; order: string[]; requiresBuild: boolean };
export type PreparedPluginOperation = { binding: PluginBinding; tool: PluginTool; arguments: Record<string, unknown>; resources: Resource[] };
export type PluginExecution = { outcome: 'succeeded' | 'failed' | 'cancelled' | 'uncertain'; released: boolean; value: unknown };
export type PluginOperationContext = { taskId: string; attemptId: string; authorize: () => Promise<boolean>; signal: AbortSignal };
export type PluginOwnerActionContext = { commandId: string; expectedStateRevision?: number; authorize: () => Promise<boolean>; signal: AbortSignal; owner: true; taskId?: string; stageOnly?: boolean; recordProcess?: (id: string) => Promise<void> };
export type PluginOwnerActionRecord = { format: 1; commandId: string; binding: PluginBinding; action: string; inputDigest: string; createdAt: string; sentAt: string | null; execution?: PluginExecution };
export type PluginInstalled = { reference: PluginRef; manifest: PluginManifest; receipt: PluginReceipt; path: string; integrity?: 'verified' | 'unverified' | 'invalid'; verifiedAt?: string; error?: string };
export type PluginProgress = { id: string; phase: 'acquiring' | 'validating' | 'resolving' | 'building' | 'checking' | 'staging' | 'adopting' | 'stopping' | 'complete' | 'failed'; packageId?: string; bytes?: number; totalBytes?: number; detail?: string; at: string };
export type PluginJobSummary = { id: string; kind: 'install' | 'update' | 'select' | 'uninstall'; status: 'accepted' | 'running' | 'completed' | 'failed' | 'interrupted' | 'cancelled'; acceptedAt: string; updatedAt: string; pendingId?: string; progress?: PluginProgress; error?: string };
export type PluginLibraryState = { state: PluginState; installed: PluginInstalled[]; recovery?: { dispatchSuspended: true; reason: string }; jobs?: PluginJobSummary[]; errors?: { digest: string; error: string; reference?: PluginRef }[]; progress: PluginProgress[]; host: { kind: 'server' | 'desktop'; id: string; local: boolean }; trust: 'Executable plugins run with your Windows account authority. Plugin processes are not an OS sandbox.' };
export type PluginSubmission = { operationId: string; library: PluginLibraryState };
export type PluginAsset = { mediaType: 'image/svg+xml' | 'image/png' | 'image/webp' | 'image/gif'; base64: string; sha256: string; bytes: number };
export type PluginSandboxView = { title: string; html: string; actions: string[] };
export type PluginCatalog = { format: 1; id: string; packages: { id: string; version: string; name: string; description: string; author?: string; url: string; sha256: string; bytes: number }[] };
export type PluginInstallSource = { kind: 'local'; path: string } | { kind: 'archive'; path: string; sha256?: string }
  | { kind: 'bundle'; base64: string; sha256: string }
  | { kind: 'git'; url: string; commit?: string; ref?: string; subdirectory?: string }
  | { kind: 'catalog'; catalog: string; id: string; version: string; sha256?: string };
export type PluginManagementCommand = { kind: 'install'; source: PluginInstallSource } | { kind: 'select'; expectedGeneration: number; packages: PluginSelection[] }
  | { kind: 'update'; package: PluginRef; expectedGeneration: number; source?: PluginInstallSource }
  | { kind: 'dismiss-job'; jobId: string }
  | { kind: 'cancel-job'; jobId: string }
  | { kind: 'uninstall'; package: PluginRef; expectedGeneration: number; disableDependents?: boolean } | { kind: 'cancel-pending'; expectedGeneration: number; pendingId: string }
  | { kind: 'action'; binding: PluginBinding; action: string; arguments: Record<string, unknown>; commandId: string; expectedStateRevision?: number };
export type PluginWorkerRequest = { protocol: 1; id: string; binding: PluginBinding; method: 'activate' | 'invoke' | 'prepare' | 'recover' | 'deactivate'; handler?: string; input?: unknown; context?: { taskId: string; attemptId: string }; cleanup?: boolean };
export type PluginWorkerResponse = { protocol: 1; id: string; ok: boolean; value?: unknown; error?: string };
export type PluginBrokerRequest = { protocol: 1; broker: true; id: string; callId: string; method: 'credential.read' | 'credential.write' | 'credential.disconnect' | 'state.read' | 'state.write' | 'network.fetch' | 'import.retain'; input: unknown };
export type PluginWorkerContext = { signal: AbortSignal; taskId?: string; attemptId?: string; broker(method: PluginBrokerRequest['method'], input: unknown): Promise<unknown> };
export type PluginModule = { activate?(context: PluginWorkerContext): Promise<void> | void; deactivate?(context: PluginWorkerContext): Promise<void> | void;
  handlers: Record<string, (input: unknown, context: PluginWorkerContext) => Promise<unknown> | unknown> };
export const samePlugin = (a: PluginRef, b: PluginRef) => a.id === b.id && a.version === b.version && a.digest === b.digest;
