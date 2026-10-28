import { WebSourceReader, readWebSourcesTool } from './web-sources.ts';
import { recallUseSchema } from '../knowledge/recall-schema.ts';
import { parseOwnerQuestion } from '../../../../packages/protocol/src/questions.ts';
import { SourceImporter, SourceImportFailure } from '../knowledge/importer.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { persistenceDetail, type Persistence } from '../persistence.ts';
import type { ImportRequest } from '../knowledge/import-store.ts';
import type { TaskClaim, Task } from '../../../../packages/protocol/src/work.ts';
import { CandidateCleanup } from '../self-change/cleanup.ts';
import { selfChangeRecovery } from '../self-change/recovery-feedback.ts';
import type { ChangeCommitMessage } from '../../../../packages/protocol/src/self-change.ts';
import Ajv from 'ajv';
import { join, basename, extname, dirname } from 'node:path';
import { WorkspaceFiles, type FileReference } from './files.ts';
import { InstalledSkills } from './skills.ts';
import { WindowsProcess } from './process.ts';
import { powershellCommand } from './shell-command.ts';
import { ShellSessions, shellSessionPolicy, type ShellSessionResult } from './shell-sessions.ts';
import { applyWorkspacePatch, PatchRecoveryError } from './file-patch.ts';
import { filePatchPolicy, parseFilePatch } from './file-patch-parser.ts';
import type { ToolSchema } from '../models/request.ts';
import type { Resource } from '../../../../packages/protocol/src/work.ts';
import { randomUUID } from 'node:crypto';
import { stat, readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { BrowserTools, browserTools, browserToolNames } from './browser.ts';
import { imageTool, imageMediaType } from './images.ts';
import { retainWorkspaceAsset } from './assets.ts';
import { extractDocument, findDocument, type DocumentExtractionRequest } from './documents.ts';
import type { DocumentFindRequest } from '../knowledge/document-find.ts';
import { ScreenTools, screenTools, screenToolNames } from './screen.ts';
import { Checkpoints } from '../checkpoints.ts';
import { historyTool } from './history.ts';
import { compactContextTool } from './context.ts';
import { toolkitTools, toolkitToolNames } from '../toolkit/tools.ts';
import { ToolkitPrograms } from '../toolkit/programs.ts';
import { selfChangeTools, selfChangeToolNames } from '../self-change/tools.ts';
import { ChangeCandidates, ChangeExecutionError } from '../self-change/candidates.ts';
import { RuntimeReleases, type RuntimeSwitch } from '../self-change/releases.ts';
import { EnginePackages } from '../self-change/engine-packages.ts';
import { EngineState } from '../self-change/engine-state.ts';
import selfChangeContract from '../../../../resources/prompts/self-change.md';
import { sourceCheckout } from '../self-change/source-checkout.ts';
import { sourceInspection } from '../self-change/source-inspection.ts';
import { PersonalSource } from '../self-change/personal-source.ts';
import { ensureDevelopment } from '../self-change/development.ts';
import { processEnvironment } from './process.ts';
import { runningSource } from '../self-change/base.ts';
import { WebSearch, SearchError } from './web-search.ts';
import { diagnosticTools, diagnosticToolNames } from './diagnostic-tools.ts';
import { threadImportTool } from '../thread-history/import-tool.ts';
import { loadWorkspaceDependencies } from './skill-runtime.ts';
import { JavaScriptSessions, javascriptTools, javascriptToolNames, javascriptPolicy, javaScriptExecution } from './javascript/index.ts';
import { McpRuntime } from '../mcp/runtime.ts';
import { mcpTools, mcpToolNames } from '../mcp/tools.ts';
import { launchExternalProjectTool } from '../toolkit/external-project-tools.ts';
import { launchExternalProject } from '../toolkit/external-project-launch.ts';
import { applicationRequest, launchApplication, launchApplicationTool } from './applications.ts';
import { findApplication, findApplicationTool } from './application-discovery.ts';
import { MediaConfiguration } from '../media/configuration.ts';
import { MediaService } from '../media/service.ts';
import { mediaTools, mediaToolNames } from '../media/tools.ts';
import { stageMcpImages } from '../mcp/images.ts';
import { BackgroundTools, backgroundTool } from './background-tools.ts';
import type { McpResult } from '../mcp/types.ts';
import type { PluginRuntime, PluginRuntimeCatalog } from '../plugins/runtime.ts';
import type { PluginOperationContext } from '../../../../packages/protocol/src/plugins.ts';
import type { WorkAttempt } from '../../../../packages/protocol/src/work.ts';
import type { ToolFamily } from './tool-catalog.ts';
import { admittedPluginOperation, pluginOperationField, pluginToolSchema } from './plugin-operation.ts';
import type { SkillRoot } from './skill-metadata.ts';
import { contextToolNames, knowledgeWriteTool, consolidationTool, memoryInsightTool } from '../knowledge/tools.ts';
import { delegationToolNames } from './delegation.ts';
import { PluginTaskLibrary, pluginLibraryTools, pluginLibraryToolNames } from '../plugins/task-tools.ts';
import { pluginFailureMessage } from '../plugins/errors.ts';

const tool = (name: string, description: string, properties: Record<string, unknown>, required = Object.keys(properties)): ToolSchema => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
});
const text = { type: 'string' };
const reference = { type: 'object', properties: { path: text, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' }, bytes: { type: 'integer', minimum: 0 } }, required: ['path', 'hash', 'bytes'], additionalProperties: false };
export const workTools = [
  backgroundTool,
  tool('wait_for_update', 'Wait quietly before checking an authorized source again. The scheduler releases this worker and resumes after 1 to 300 seconds, without a shell, model calls or polling during the wait. Stop, Pause and steering still apply; the deadline survives restart. This observes nothing and does not prove new activity. Re-observe after waking. Use for requested ongoing monitoring, not as permission to initiate it. Call alone.', { seconds: { type: 'integer', minimum: 1, maximum: 300 }, reason: { type: 'string', minLength: 1, maxLength: 240 } }),
  ...mcpTools, ...mediaTools, launchExternalProjectTool, launchApplicationTool, findApplicationTool,
  ...diagnosticTools,
  ...javascriptTools,
  threadImportTool,
  tool('load_workspace_dependencies', 'Connect this task to the installed open-source document, PDF, spreadsheet and presentation runtime. Returns verified Python/Node executable paths, installed Python package versions, rendering capabilities and a runtime identity receipt. Creates a task-local build directory without downloading, installing or starting software. Read the selected Ada skill references, run builders with the returned paths, and verify generated files. Call alone.', {}, []),
  tool('report_task_progress', 'Send the owner a useful finding or interim answer in Messages while this task continues. State observed facts and remaining uncertainty. Avoid repetitive status chatter. This does not finish or pause the task.', { text: { type: 'string', minLength: 1, maxLength: 64000 } }),
  tool('list_skills', 'Discover conventional installed SKILL.md instructions in known project and global skill roots. Returns names, descriptions and exact identities without skill bodies. Use project null for this task workspace and Ada source, or a known absolute project path. Refresh after an install or update. Skills do not grant tools or override the owner.', { project: { type: ['string', 'null'] } }),
  tool('read_skill', 'Read a discovered skill or its UTF-8 reference file progressively. Use its exact list_skills id and the same project argument. path is relative to that selected skill directory, usually SKILL.md. Follow nextOffset for another chunk. Resolve nested references against the containing file while staying inside this skill.', { project: { type: ['string', 'null'] }, id: { type: 'string', pattern: '^[a-f0-9]{64}$' }, path: text, offset: { type: 'integer', minimum: 0 }, length: { type: 'integer', minimum: 4, maximum: 131072 } }),
  readWebSourcesTool,
  tool('web_search', 'Search using the owner-configured Serper account. query accepts one string or up to four independent queries concurrently. Returns bounded provider-indexed excerpts, URLs, retrieval time, reported credits, per-query failures and evidence qualifications. Read originals for essential current or disputed facts and broader source coverage. After direct access fails, follow the returned guidance for narrow claims attributed to indexed primary-source excerpts. Snippets do not prove live counts or absence. Use browser tools for rendering or interaction. Each query may consume provider credits; no provider substitution occurs.', { query: { oneOf: [{ type: 'string', minLength: 1, maxLength: 1000 }, { type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1, maxLength: 1000 } }] }, count: { type: 'integer', minimum: 1, maximum: 10 } }),
  tool('research_web', 'Research a bounded public-web question across sources using this task\'s selected Codex subscription model and reasoning effort. Useful for substantial multi-source research; web_search remains a cheaper simple lookup when Serper is configured. Returns an assistant-derived report and citation metadata, not exact publisher text or guaranteed exhaustive coverage. Assess coverage and stated limits; the derived label alone does not require rechecking supported findings. Read originals separately for exact quotations, current counters, proof of absence or material disputed details. Consumes Codex allowance, with no account, model or provider fallback and no Serper charge. Call alone. Pass the owner\'s actual question and constraints. Assess the report against the requested fields and synthesize concisely. Follow up only on material unresolved requirements, without repeating supported work. When examples are open, pass the selection criteria without inventing suggested names or extra verification requirements; preserve fixed items, rankings and exhaustive goals. Only available for owner work on an enabled Codex route.', { question: { type: 'string', minLength: 1, maxLength: 4000 }, urls: { type: 'array', maxItems: 8, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 2000 } } }, ['question']),
  historyTool,
  compactContextTool,
  ...toolkitTools,
  ...selfChangeTools,
  ...pluginLibraryTools,
  tool('create_checkpoint', 'Create and verify a local database and asset checkpoint before a requested system change, or when the owner asks. Does not undo external actions. Run alone. Returns the verified checkpoint identity.', {}),
  ...browserTools,
  ...screenTools,
  imageTool,
  tool('render_document_page', 'Render one retained PDF page as an image linked to its original. Use inspect_image next for scanned text, diagrams or layout with an enabled vision model. Rendering itself performs no model call. Run alone.', { recordId: { type: 'string', minLength: 1 }, revisionId: { type: 'string', minLength: 1 }, firstPage: { type: 'integer', minimum: 1 } }),
  tool('extract_document', 'Extract text from an exact retained PDF revision, in ranges of up to 20 pages. Use find_document to locate exact phrases across a PDF without reading each page preview. No OCR or visual interpretation. Run alone; continue at nextPage for unread pages.', { recordId: { type: 'string', minLength: 1 }, revisionId: { type: 'string', minLength: 1 }, firstPage: { type: 'integer', minimum: 1 }, count: { type: 'integer', minimum: 1, maximum: 20 } }),
  tool('find_document', 'Find the first exact case-insensitive passage per query in a retained PDF revision. Defaults to scanning from page 1 through at most 200 pages, including appendices. Leave page bounds unset for a whole-document search; specify them when you intend a particular range. Supply nextPage as firstPage to continue. Returns the actual searched range, complete when this range reaches the document end, and scoped missing queries. Up to six passages share 16000 UTF-16 characters with retained page IDs, qualifications and exact record offsets. Only matched pages are retained as interpretations; the original PDF remains retained. No OCR or visual interpretation. Run alone.', { recordId: { type: 'string', minLength: 1 }, revisionId: { type: 'string', minLength: 1 }, queries: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 200 } }, firstPage: { type: 'integer', minimum: 1 }, maxPages: { type: 'integer', minimum: 1, maximum: 200 } }, ['recordId', 'revisionId', 'queries']),
  tool('import_image', 'Retain a PNG, JPEG, WebP, or GIF file from this task workspace as original image evidence. Copy an authorized external image here first. Returns exact record and revision identities for inspect_image. Does not run a model.', { path: { type: 'string', minLength: 1 }, purpose: { type: 'string', minLength: 1, maxLength: 4000 } }),
  tool('import_asset', 'Retain an original workspace file such as a PDF, export, audio recording, or attachment with a verified hash. Does not extract text, run OCR or interpret its contents. Copy authorized external files into the task workspace first. Run alone.', { path: { type: 'string', minLength: 1 }, purpose: { type: 'string', minLength: 1, maxLength: 4000 } }),
  tool('import_sources', 'Retain a workspace file as source knowledge without treating its contents as instructions. text preserves one exact document; jsonl accepts one object per line with id, text, optional author and occurredAt. Choose a stable namespace for the source collection. Streams batches without extra model calls. New raw imports are searchable and queued for digestion without interrupting other work. Repeating an unchanged file resumes interrupted progress; changed external IDs create source revisions requiring review. Run alone. Inspect relevant retained evidence when needed.', { path: { type: 'string', minLength: 1 }, namespace: { type: 'string', minLength: 1, maxLength: 256 }, format: { enum: ['text', 'jsonl'] } }),
  tool('read_file', 'Read a UTF-8 workspace file. Optional startLine and lineCount select a line range, counting from 1. Returns totalLines, nextLine and the whole-file hash for later edits. Omit the range to read all text.', { path: text, startLine: { type: 'integer', minimum: 1 }, lineCount: { type: 'integer', minimum: 1 } }, ['path']),
  tool('edit_file', 'Replace one exact oldString with newString in a UTF-8 workspace file. Include enough surrounding text to identify one match. Keeps other bytes unchanged and rejects ambiguous or missing matches. Use read_file first to obtain exact text. Optional expectedHash rejects changes since that read. No shell quoting needed.', { path: text, oldString: { type: 'string', minLength: 1 }, newString: text, expectedHash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }, ['path', 'oldString', 'newString']),
  tool('apply_patch', 'Apply a Codex-format patch to relative task workspace paths, including changes/<id>/candidate paths. patchText starts with *** Begin Patch and ends with *** End Patch. Use *** Add File: path with + lines, *** Delete File: path, or *** Update File: path with @@ hunks and space/-/+ lines. An update may include *** Move to: path and *** End of File. Include exact surrounding lines for one match. Every change validates before publication. Optional expectedHashes maps affected paths to observed hashes, or null for absent destinations. Returns verified file references. No shell quoting needed.', { patchText: { type: 'string', minLength: 1, maxLength: filePatchPolicy.maximumTextBytes }, expectedHashes: { type: 'object', additionalProperties: { type: ['string', 'null'], pattern: '^[a-f0-9]{64}$' } } }, ['patchText']),
  tool('inspect_file', 'Stream a regular workspace file up to 512 MB and return its exact SHA-256 hash and byte length without converting binary content to text. Use before delivering a file. Individual upload tools have their own smaller size limits.', { path: text }),
  tool('list_files', 'List one workspace directory. Empty path means the workspace root.', { path: text }),
  tool('write_file', 'Write a UTF-8 destination file and read it back to verify its bytes. expectedHash is the hash read from this same destination path, never a source file hash. Use JSON null to create a destination that does not exist.', { path: text, text, expectedHash: { type: ['string', 'null'], pattern: '^[a-f0-9]{64}$' } }),
  tool('run_shell', 'Run Windows PowerShell 5.1 in this task workspace, initially with ErrorActionPreference Stop. Returns an owned session ID after at most one second if still running. Use write_stdin to poll or cancel it. Search a known file or narrow directory with rg before scanning a broader tree. Descendants remain owned and cancelled together. Use launch_application for a requested desktop app that should stay open after this task, including media playback. Exit code alone does not verify the task goal.', { script: text }),
  tool('exec_command', 'Start a Windows PowerShell command in this task workspace. Returns output and an owned session ID if still running after yield_time_ms. Use write_stdin to poll that session or provide stdin. The running command retains exclusive local resources until its whole process tree exits. Stop cancels that tree. Do not launch persistent services or local model inference automatically.', { cmd: text, yield_time_ms: { type: 'integer', minimum: 0, maximum: shellSessionPolicy.maxYieldMs } }, ['cmd']),
  tool('write_stdin', 'Poll an owned shell session with empty chars, send UTF-8 stdin, or cancel its process tree with cancel true. Use the session.id returned by exec_command as session_id. Returns new output and terminal state when the entire process tree settles. Only this task can control its sessions.', { session_id: text, chars: text, cancel: { type: 'boolean' }, yield_time_ms: { type: 'integer', minimum: 0, maximum: shellSessionPolicy.maxYieldMs } }, ['session_id']),
  tool('ask_owner', 'Ask one concise question needed to continue this task. The question appears in chat and the task waits for the owner. Use when missing information or a decision can resolve a blocker. Run alone.', { question: { type: 'string', minLength: 1, maxLength: 2000 }, mode: { enum: ['text', 'single', 'multiple'] }, options: { type: 'array', maxItems: 8, items: { type: 'object', properties: { label: { type: 'string', minLength: 1, maxLength: 120 }, description: { type: 'string', maxLength: 400 } }, required: ['label'], additionalProperties: false } } }, ['question']),
  tool('finish_task', 'Deliver the complete final answer in summary. For owner tasks it appears verbatim in Messages and the task thread, without a second model rewrite. Use text, or after reviewing a ready research_web report use {researchOperationId: its operation ID} to deliver its complete answer unchanged. References require completed outcome, the same ID in evidence, and a successful, released, untruncated report from this task. Keep useful Markdown, hyperlinks and requested detail. Put verification operation IDs in evidence, not in ordinary prose. Use ask_owner when an owner answer can resolve a blocker. Otherwise set outcome to blocked if the requested result was not achieved, and explain why. List delivered files with observed hashes and byte lengths. Empty files/evidence are allowed for a purely textual answer.', {
    recall: recallUseSchema, summary: { oneOf: [text, { type: 'object', additionalProperties: false, properties: { researchOperationId: { type: 'string', pattern: '^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$' } }, required: ['researchOperationId'] }] }, files: { type: 'array', items: reference }, evidence: { type: 'array', description: 'Exact operationId strings from successful tool result receipts that verify the result. Never descriptions, tool names or native tool-call IDs. Use [] for a purely textual answer without executed checks.', items: text }, outcome: { enum: ['completed', 'blocked'] },
  }, ['summary', 'files', 'evidence', 'outcome']),
];
export type ToolExecution = { outcome: 'succeeded' | 'failed' | 'cancelled' | 'uncertain'; released: boolean; value: unknown };
export const reservedWorkToolNames = () => [...new Set([...workTools.map(tool => tool.function.name), ...contextToolNames, ...delegationToolNames, knowledgeWriteTool.function.name, consolidationTool.function.name, memoryInsightTool.function.name, 'discover_tools'])];
function shellExecution(result: ShellSessionResult): ToolExecution {
  return { outcome: result.session.state === 'running' ? 'succeeded' : result.outcome === 'exited' ? result.exitCode === 0 ? 'succeeded' : 'failed' : result.outcome,
    released: result.released, value: { ...result, goalVerified: false } };
}

export class LocalTools {
  private plugins?: PluginRuntime;
  private pluginLibrary?: PluginTaskLibrary;
  private readonly shells: ShellSessions;
  private readonly javascript: JavaScriptSessions;
  private readonly mcp: McpRuntime;
  private readonly media: MediaService;
  private readonly candidateCleanup: CandidateCleanup;
  private readonly webSearch: WebSearch;
  private readonly background: BackgroundTools;
  private readonly validators = new Map(workTools.map(schema => [schema.function.name, new Ajv({ strict: false }).compile(schema.function.parameters)]));
  constructor(private readonly directory: string, private readonly processes = new WindowsProcess(), private readonly browsers = new BrowserTools(), private readonly screen = new ScreenTools(), private checkpoints?: Checkpoints) {
    this.webSearch = new WebSearch(directory); this.candidateCleanup = new CandidateCleanup(directory); this.shells = new ShellSessions(processes);
    this.background = new BackgroundTools(directory, undefined, (task, id) => this.screen.selectedWindow(task, id));
    this.mcp = new McpRuntime(directory);
    this.media = new MediaService(new MediaConfiguration(directory));
    this.javascript = new JavaScriptSessions({ processes: processes.withOutputLimit(javascriptPolicy.sessionProtocolBytes + 1_000_000),
      workerPath: join(processes.runtimeDirectory, 'javascript-worker.cjs'), environment: processEnvironment(directory) });
  }
  attachPlugins(runtime: PluginRuntime) { this.plugins = runtime; return this; }
  attachPluginLibrary(library: PluginTaskLibrary) { this.pluginLibrary = library; return this; }
  recoverPluginLibrary(attempt: WorkAttempt) { return this.pluginLibrary?.recover(attempt.taskId, attempt.id, attempt.adapter); }
  async pluginCatalog(): Promise<PluginRuntimeCatalog> {
    const value = await this.plugins?.catalog() ?? { tools: [], guidance: [], settings: [], views: [], themes: [], skills: [], hooks: [] };
    const core = new Set(reservedWorkToolNames());
    for (const entry of value.tools) if (core.has(entry.name)) throw new Error('A plugin tool conflicts with a core tool. Change its alias before enabling it.');
    return value;
  }
  async pluginFamilies(): Promise<ToolFamily[]> {
    const families = new Map<string, ToolFamily>();
    for (const entry of this.preferredPluginTools(await this.pluginCatalog())) {
      let family = families.get(entry.tool.family.id);
      if (!family) { family = { ...entry.tool.family, tools: [] }; families.set(family.id, family); }
      family.tools.push(entry.name);
    }
    return [...families.values()];
  }
  async pluginGuidance(names: string[]) { const text = await this.plugins?.guidance(names); return text ? [{ text, names }] : []; }
  async prepareOperation(taskId: string, name: string, args: Record<string, unknown>, context: PluginOperationContext) {
    if (Object.hasOwn(args, pluginOperationField)) throw new Error('Tool requests cannot supply host operation metadata.');
    const entry = (await this.pluginCatalog()).tools.find(entry => entry.name === name);
    if (!entry || !this.plugins) return { resources: await this.prepare(taskId, name, args), request: args };
    const prepared = await this.plugins.prepare(name, args, context);
    return { resources: prepared.resources, request: { ...args, [pluginOperationField]: prepared } };
  }
  async executeOperation(taskId: string, attemptId: string, name: string, args: Record<string, unknown>, request: unknown, signal: AbortSignal, authorize: () => Promise<boolean>) {
    const prepared = admittedPluginOperation(request);
    if (!prepared) return this.execute(taskId, attemptId, name, args, signal, authorize);
    if (!this.plugins) return { outcome: 'failed' as const, released: true, value: { error: 'This admitted plugin version is unavailable. No action was dispatched.' } };
    return this.plugins.execute(prepared, { taskId, attemptId, signal, authorize });
  }
  async recoverPlugin(attempt: WorkAttempt) {
    const prepared = admittedPluginOperation(attempt.request); if (!prepared) return;
    if (!this.plugins) return { outcome: 'uncertain' as const, released: false, value: { error: 'The admitted plugin runtime is unavailable. Cleanup is unconfirmed. No call was replayed.', effectMayHaveOccurred: prepared.tool.effect !== 'read' } };
    return this.plugins.recover(prepared.binding, prepared.tool, prepared.arguments, { taskId: attempt.taskId, attemptId: attempt.id, signal: AbortSignal.timeout(30000), authorize: async () => true });
  }
  private preferredPluginTools(catalog: PluginRuntimeCatalog) {
    return catalog.tools.filter(entry => !entry.tool.aliases?.length || entry.name === entry.tool.aliases[0]);
  }
  pluginSchemas(catalog: PluginRuntimeCatalog) { return this.preferredPluginTools(catalog).map(pluginToolSchema); }
  notifyPluginTask(event: 'task-start' | 'task-stop', context: PluginOperationContext, input?: unknown) { return this.plugins?.notify(event, context, input).catch(error => [{ error: pluginFailureMessage(error, value => this.plugins!.brokers.redact(value)) }]) ?? Promise.resolve([]); }
  private async installedSkills() {
    const roots: SkillRoot[] = (await this.pluginCatalog()).skills.map(item => {
      const path = join(item.path, item.contribution.path);
      return { path: extname(path) === '.md' ? dirname(path) : path, scope: 'plugin', plugin: { name: item.package.id, version: item.package.version, license: 'See retained package metadata.', cache: 'ada', directory: item.path } };
    });
    return new InstalledSkills(this.directory, undefined, roots);
  }
  cleanupChangesDue() { return this.candidateCleanup.due(); }
  cleanupChanges(tasks: Parameters<CandidateCleanup['run']>[0], authorize: (taskId: string) => Promise<boolean>) { return this.candidateCleanup.run(tasks, authorize); }
  cleanupClaimChanges(task: Task, claim: TaskClaim, authorize: (taskId: string) => Promise<boolean>) { return this.candidateCleanup.run([task], authorize, claim); }
  async close() { await this.background.close(); await this.shells.close(); await this.javascript.close(); await this.mcp.close(); await this.plugins?.close(); await this.screen.close(); await this.browsers.closeAll(); }
  shellTaskIds() { return this.shells.taskIds(); }
  cancelShellTask(taskId: string) { return this.shells.cancelTask(taskId); }
  cancelShells() { return this.shells.cancelAll(); }
  javascriptTaskIds() { return this.javascript.taskIds(); }
  hasPendingJavaScript(taskId: string) { return this.javascript.hasPending(taskId); }
  async cancelRuntimeTask(taskId: string) { await this.background.closeTask(taskId); await this.screen.taskState(taskId, false, false); await this.javascript.cancelTask(taskId); await this.mcp.closeTask(taskId); await this.plugins?.closeTask(taskId); }
  async cancelRuntimes() { await this.background.close(); await this.screen.retainOnly(new Set()); await this.javascript.cancelAll(); await this.mcp.close(); await this.plugins?.retainOnly(new Set()); }
  recoverMcp(taskId: string, attemptId: string, args: Record<string, unknown>) { return this.mcp.recover(taskId, attemptId, args); }
  async javascriptTerminal(taskId: string, cellId: string) { return javaScriptExecution(await this.javascript.terminal(taskId, cellId)); }
  async recoverJavaScript(attemptId: string, sessionIds: string[]) {
    let result: ToolExecution | undefined;
    for (const sessionId of new Set([attemptId, ...sessionIds])) {
      result = await this.javascript.recover(attemptId, sessionId);
      if (!result) return;
    }
    return result;
  }
  async shellTerminal(taskId: string, sessionId: string) { return shellExecution(await this.shells.terminal(taskId, sessionId)); }
  async recoverShell(attemptId: string): Promise<ToolExecution | undefined> {
    if (!await this.processes.probeReleased(attemptId)) return;
    return { outcome: 'failed', released: true, value: { session: { id: attemptId, state: 'interrupted' },
      error: 'The server restarted and this shell job is confirmed released. Its completion and external effects are unknown. Inspect retained evidence before retrying.', goalVerified: false } };
  }
  resumeBrowserOwner(taskId: string) { this.browsers.resumeOwner(taskId); }
  showBrowserOwner(taskId: string) { return this.browsers.showOwner(taskId); }
  async retainBrowsers(taskIds: Set<string>) { await this.background.retain(taskIds); this.shells.retain(taskIds); await this.javascript.retain(taskIds); await this.mcp.retainOnly(taskIds); await this.plugins?.retainOnly(taskIds); await this.screen.retainOnly(taskIds); await this.browsers.retainOnly(taskIds); }
  workspace(taskId: string) { return new WorkspaceFiles(join(this.directory, 'workspaces', taskId)); }
  async developmentContext(taskId: string) {
    const checkout = await sourceCheckout(this.directory), projects = [this.workspace(taskId).root, ...(checkout ? [checkout] : [])];
    const candidates = (await (await this.installedSkills()).roots(projects)).roots.map(root => root.path);
    const skillRoots = (await Promise.all(candidates.map(async path => await stat(path).then(value => value.isDirectory(), () => false) ? path : null)))
      .filter((path): path is string => path !== null);
    const unslopSkill = (await Promise.all(skillRoots.map(async root => {
      const path = join(root, 'unslop', 'SKILL.md');
      return await stat(path).then(value => value.isFile(), () => false) ? path : null;
    }))).find(path => path !== null) ?? null;
    const migration = await readFile(join(this.directory, 'home-migration.json'), 'utf8').then(text => JSON.parse(text) as { direction?: string; phase?: string; sourceDirectory?: string }).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    return { taskId, taskWorkspace: this.workspace(taskId).root, sourceCheckout: checkout, skillRoots, unslopSkill, skillCatalogTool: 'list_skills',
      executionHost: { name: hostname(), dataDirectory: this.directory, toolsRunOn: 'server-host' },
      ...(migration?.direction === 'incoming' && migration.phase === 'complete' ? { homeMigration: { previousDataDirectory: migration.sourceDirectory,
        currentDataDirectory: this.directory, transferredWorkStartedPaused: true, externalFilesTransferred: false } } : {}) };
  }
  async prepare(taskId: string, name: string, args: Record<string, unknown>): Promise<Resource[]> {
    const validate = this.validators.get(name);
    if (!validate || !validate(args)) throw new Error('The tool request does not match an available tool.');
    if (pluginLibraryToolNames.has(name)) { if (!this.pluginLibrary) throw new Error('The managed package library is unavailable.'); return this.pluginLibrary.prepare(taskId, name); }
    if (diagnosticToolNames.has(name)) return [{ key: 'diagnostics', mode: 'read' }];
    const files = this.workspace(taskId); await files.initialize();
    if (mediaToolNames.has(name)) return this.media.resources(files, name, args);
    if (mcpToolNames.has(name)) return name === 'mcp_discover' && args.server === undefined ? [{ key: 'mcp/configuration', mode: 'read' }] : [
      { key: 'local', mode: name === 'mcp_call' ? 'write' : 'read' }, { key: `mcp/${taskId}/${encodeURIComponent(String(args.server))}`, mode: 'write' },
      ...(name === 'mcp_call' ? [await files.resource('.ada-mcp', 'write')] : []),
    ];
    if (name === 'launch_external_project') return [{ key: 'local', mode: 'write' }, { key: `external-project/${String(args.id)}`, mode: 'write' }];
    if (javascriptToolNames.has(name)) return this.javascript.prepare(taskId, name, args, files);
    if (name === 'apply_patch') {
      const paths = parseFilePatch(args.patchText as string).flatMap(patch => patch.kind === 'update' && patch.moveTo ? [patch.path, patch.moveTo] : [patch.path]);
      const resources = await Promise.all(paths.map(path => files.resource(path, 'write')));
      if (new Set(resources.map(resource => resource.key)).size !== resources.length) throw new Error('Each patch path must appear only once, including move destinations.');
      return resources;
    }
    if (name === 'list_skills' || name === 'read_skill') return [{ key: 'skills', mode: 'read' }];
    if (name === 'load_workspace_dependencies') return [await files.resource('.ada-artifacts', 'write'), { key: 'local', mode: 'write' }];
    if (name === 'import_external_thread') return [{ key: 'knowledge/thread-history', mode: 'write' }];
    if (name === 'read_web_sources') return [{ key: 'web/sources', mode: 'read' }];
    if (name === 'web_search') return [{ key: 'web/search', mode: 'read' }];
    if (name === 'research_web') return [{ key: 'web/research', mode: 'read' }];
    if (selfChangeToolNames.has(name)) return [{ key: 'local', mode: ['self_change_contract', 'prepare_self_change', 'rebase_self_change', 'evaluate_self_change', 'reassess_self_change', 'qualify_self_change', 'stage_self_change', 'request_runtime_change', 'stage_engine_change', 'request_engine_change'].includes(name) ? 'write' : 'read' }];
    if (toolkitToolNames.has(name)) return ['register_toolkit', 'toolkit_action', 'restore_toolkit'].includes(name)
      ? [{ key: 'local', mode: 'write' }, { key: 'toolkit', mode: 'write' }]
      : [{ key: 'toolkit', mode: 'read' }];
    if (name === 'create_checkpoint') return [{ key: 'checkpoints', mode: 'write' }];
    if (name === 'inspect_image') return [{ key: `knowledge/image/${encodeURIComponent(args.recordId as string)}`, mode: 'read' }];
    if (name === 'extract_document' || name === 'find_document' || name === 'render_document_page') return [{ key: `knowledge/document/${encodeURIComponent(args.recordId as string)}`, mode: 'read' }];
    if (screenToolNames.has(name)) return [{ key: 'local', mode: name === 'screen_act' || name === 'screen_observe' && (args.mode === 'brief' || args.target !== undefined && args.target !== 'foreground') ? 'write' : 'read' }];
    if (name === 'background_workspace') return [{ key: 'local', mode: 'read' }, { key: `background/${taskId}`, mode: 'write' }, ...this.background.resources(taskId, args)];
    if (browserToolNames.has(name)) return [{ key: 'local', mode: 'read' }, { key: `browser/${taskId}`, mode: 'write' }, ...(['browser_upload', 'browser_download'].includes(name) ? [await files.resource(args.path as string, name === 'browser_download' ? 'write' : 'read')] : [])];
    if (name === 'import_sources') return [await files.resource(args.path as string, 'read'), { key: `knowledge/import/${encodeURIComponent(args.namespace as string)}`, mode: 'write' }];
    if (name === 'find_application') return [{ key: 'local', mode: 'read' }];
    if (name === 'launch_application') { applicationRequest(args); return [{ key: 'local', mode: 'write' }]; }
    if (name === 'run_shell') return [{ key: 'local', mode: 'write' }, await files.resource('', 'write')];
    if (name === 'exec_command') return [{ key: 'local', mode: 'write' }, await files.resource('', 'write')];
    if (name === 'write_stdin') { this.shells.assertOwned(taskId, args.session_id as string); return []; }
    if (name === 'wait_for_update') {
      if (this.shells.hasTask(taskId) || this.javascript.hasPending(taskId) || this.mcp.hasPending(taskId)) throw new Error('Poll or cancel active task tools before waiting for new activity.');
      return [];
    }
    if (name === 'report_task_progress') return [];
    if (name === 'ask_owner') { parseOwnerQuestion(args); return []; }
    if (name === 'finish_task') {
      if (this.mcp.hasPending(taskId)) throw new Error('Wait for the active plugin call before finishing. Idle plugin connections close automatically.');
      if (this.javascript.hasPending(taskId)) throw new Error('Poll or cancel the pending JavaScript evaluation before finishing. Idle JavaScript sessions close automatically.');
      if (this.shells.hasTask(taskId)) throw new Error('Poll or stop this task\'s running shell session before finishing. A launch receipt does not prove command completion.');
      const resources = await Promise.all((args.files as FileReference[]).map(file => files.resource(file.path, 'read')));
      return [...new Map(resources.map(resource => [resource.key, resource])).values()];
    }
    return [await files.resource(args.path as string, ['write_file', 'edit_file'].includes(name) ? 'write' : 'read')];
  }
  async importSources(persistence: Persistence, claim: TaskClaim, attemptId: string, args: Record<string, unknown>, signal: AbortSignal) {
    const importer = new SourceImporter(persistence, new KnowledgeAssets(this.directory, persistence));
    try { return await importer.run(claim, attemptId, args as ImportRequest, this.workspace(claim.taskId), signal); }
    catch (error) {
      if (!(error instanceof SourceImportFailure)) throw error;
      return { error: error.message, progress: error.progress, partial: error.progress.ordinal > 0,
        recovery: 'Committed originals remain retained and searchable. Inspect the failing record. Repeating the unchanged file resumes its committed cursor; corrected content needs the same stable external identities.' };
    }
  }
  async extractDocument(persistence: Persistence, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, render = false, admission?: { claim: TaskClaim; attemptId: string }) {
    return extractDocument(persistence, this.directory, { count: 1, ...args } as DocumentExtractionRequest, signal, authorize, render,
      admission && !render ? extracted => persistence.context('retainDocumentExtraction', admission.claim, admission.attemptId, extracted) : undefined);
  }
  async findDocument(persistence: Persistence, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, admission?: { claim: TaskClaim; attemptId: string }) {
    return findDocument(persistence, this.directory, args as DocumentFindRequest, signal, authorize,
      admission ? extracted => persistence.context('retainDocumentExtraction', admission.claim, admission.attemptId, extracted) : undefined);
  }
  async toolkit(persistence: Persistence, claim: TaskClaim, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal) {
    return new ToolkitPrograms(this.directory, this.processes).execute(persistence, claim, attemptId, name, args, signal);
  }
  async checkpoint(persistence: Persistence, attemptId: string, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before checkpoint creation.' } };
    this.checkpoints ??= new Checkpoints(this.directory, persistence);
    const checkpoint = await this.checkpoints.create(signal, attemptId);
    return { outcome: 'succeeded', released: true, value: { checkpointId: checkpoint.id, createdAt: checkpoint.createdAt, verified: true, assets: checkpoint.assets.length } };
  }
  async recoverCheckpoint(persistence: Persistence, attemptId: string): Promise<ToolExecution> {
    this.checkpoints ??= new Checkpoints(this.directory, persistence);
    try {
      const checkpoint = await this.checkpoints.verify(attemptId);
      return { outcome: 'succeeded', released: true, value: { checkpointId: checkpoint.id, createdAt: checkpoint.createdAt, verified: true, assets: checkpoint.assets.length } };
    } catch {
      return { outcome: 'failed', released: true, value: { error: 'No verified checkpoint was retained for this operation.' } };
    }
  }
  async screenOperation(persistence: Persistence, taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>) {
    return this.screen.execute(persistence, this.directory, taskId, attemptId, name, args, signal, authorize,
      name === 'screen_act' ? async captureId => { await persistence.work('recordScreenInput', taskId, attemptId, captureId); } : undefined);
  }
  recoverScreen(receipt: unknown) { return this.screen.recover(receipt); }
  async recoverApplicationLookup(attemptId: string): Promise<ToolExecution | undefined> {
    if (!await this.processes.probeReleased(attemptId)) return;
    return { outcome: 'failed', released: true, value: { error: 'Restart interrupted the read-only application lookup. Its job is released; no app was launched. Find the application again.' } };
  }
  screenOwnerResponse(taskId: string) { this.screen.ownerResponded(taskId); }
  async screenTaskState(taskId: string, running: boolean, waiting: boolean, waitingForResources = false) { if (!running) await this.background.closeTask(taskId); await this.screen.taskState(taskId, running, waiting, waitingForResources); }
  backgroundOperation(persistence: Persistence, taskId: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>) { return this.background.execute(persistence, taskId, args, signal, authorize); }
  async readWebSources(persistence: Persistence, taskId: string, args: Record<string, unknown>, signal: AbortSignal, admission?: { claim: TaskClaim; attemptId: string }) {
    const requests = args.sources as Parameters<WebSourceReader['read']>[0];
    const indexed = await persistence.work('indexedPublicSources', taskId, requests.map(source => source.url));
    signal.throwIfAborted();
    const value = await new WebSourceReader(fetch, 12000, 8 * 1024 * 1024, new Set(indexed)).read(requests, signal, async (document, original) => {
      signal.throwIfAborted();
      const asset = await new KnowledgeAssets(this.directory, persistence).stage(original);
      signal.throwIfAborted();
      return admission
        ? persistence.context('retainWebDocument', admission.claim, admission.attemptId, document, asset)
        : persistence.knowledge('retainWebDocument', taskId, document, asset);
    });
    signal.throwIfAborted();
    const succeeded = value.sources.filter(source => source && typeof source === 'object' && 'ok' in source && source.ok === true).length;
    return { outcome: succeeded ? 'succeeded' as const : 'failed' as const, released: true,
      value: { ...value, partial: succeeded > 0 && succeeded < value.sources.length,
        ...(!succeeded ? { error: 'None of the requested sources could be read. Per-source failures describe the unavailable routes; use another supported source or method.' } : {}) } };
  }
  async browser(persistence: Persistence, taskId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>) {
    return this.browsers.execute(taskId, name, args, signal, authorize, async (observation, screenshot) => {
      const asset = await new KnowledgeAssets(this.directory, persistence).stage(screenshot);
      const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation',
        text: JSON.stringify(observation), occurredAt: observation.observedAt, external: { namespace: `ada/browser/${taskId}`, id: observation.id } } });
      const [image] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'asset', name: 'Browser observation', mediaType: 'image/png', ...asset, purpose: `Viewport at ${observation.topLevelUrl} on ${observation.observedAt}` },
        links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
      return { source: { recordId: source.recordId, revisionId: source.revisionId }, screenshot: { recordId: image!.recordId, revisionId: image!.revisionId, ...asset } };
    }, async (path, hash) => {
      const buffer = await this.workspace(taskId).verifiedBytes(path, hash, signal);
      const types: Record<string, string> = { '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.zip': 'application/zip' };
      return { name: basename(path), mimeType: imageMediaType(buffer) ?? types[extname(path).toLowerCase()] ?? 'application/octet-stream', buffer };
    }, (path, bytes) => this.workspace(taskId).createBinary(path, bytes, signal));
  }
  async importImage(persistence: Persistence, taskId: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    return this.importAsset(persistence, taskId, args, signal, authorize, true);
  }
  async importAsset(persistence: Persistence, taskId: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, imageOnly = false): Promise<ToolExecution> {
    return retainWorkspaceAsset(persistence, this.directory, this.workspace(taskId), taskId, args as { path: string; purpose: string }, signal, authorize, imageOnly);
  }
  async execute(taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorizeResume: () => Promise<boolean>): Promise<ToolExecution> {
    signal.throwIfAborted();
    if (pluginLibraryToolNames.has(name)) { if (!this.pluginLibrary) throw new Error('The managed package library is unavailable.'); return this.pluginLibrary.execute(taskId, attemptId, name, args, signal, authorizeResume); }
    const files = this.workspace(taskId);
    if (mediaToolNames.has(name)) return this.media.execute(files, name, args, { signal, authorize: authorizeResume });
    if (mcpToolNames.has(name)) {
      const result = await this.mcp.execute(taskId, attemptId, name, args, signal, authorizeResume);
      const value = result.value as Partial<McpResult>;
      if (!Array.isArray(value?.content)) return result;
      try { return { ...result, value: await stageMcpImages(files, attemptId, value as McpResult, signal, authorizeResume) }; }
      catch (error) { return { outcome: signal.aborted ? 'cancelled' : 'failed', released: result.released,
        value: { error: error instanceof Error ? error.message : 'Plugin images could not be retained.', effectMayHaveOccurred: true,
          _adaMcp: value._adaMcp, retryGuidance: 'The plugin call returned, but its image result could not be retained. Inspect remote effects before repeating it.' } }; }
    }
    if (name === 'launch_external_project') {
      signal.throwIfAborted();
      if (!await authorizeResume()) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before launching the project.' } };
      return { outcome: 'succeeded', released: true, value: { ...await launchExternalProject(this.directory, args.id as string), goalVerified: false } };
    }
    if (name === 'find_application') return findApplication(args.query, signal, authorizeResume, this.processes.withOutputLimit(128_000), attemptId);
    if (name === 'launch_application') return { outcome: 'succeeded', released: true, value: await launchApplication(args, signal, authorizeResume) };
    if (name === 'load_workspace_dependencies') {
      if (!await authorizeResume() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Runtime preparation stopped.' } };
      return { outcome: 'succeeded', released: true, value: await loadWorkspaceDependencies(files.root, signal, { dataDirectory: this.directory }) };
    }
    if (name === 'list_skills' || name === 'read_skill') {
      if (!await authorizeResume() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Skill discovery stopped.' } };
      try {
        const checkout = args.project === null ? await sourceCheckout(this.directory) : undefined;
        const projects = args.project === null ? [files.root, ...(checkout ? [checkout] : [])] : [args.project as string];
        const installed = await this.installedSkills();
        const value = name === 'list_skills' ? await installed.catalog(projects, signal)
          : await installed.read(projects, args.id as string, args.path as string, args.offset as number, args.length as number, signal);
        signal.throwIfAborted();
        return { outcome: 'succeeded', released: true, value };
      } catch (error) { return { outcome: signal.aborted ? 'cancelled' : 'failed', released: true, value: { error: error instanceof Error ? error.message : 'Installed skills could not be read.' } }; }
    }
    if (name === 'web_search') {
      if (!await authorizeResume() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Search stopped.' } };
      try {
        if (Array.isArray(args.query)) {
          const value = await this.webSearch.batch(args.query as string[], args.count as number, signal);
          return { outcome: value.searches.some(item => item.ok) ? 'succeeded' : 'failed', released: true, value };
        }
        return { outcome: 'succeeded', released: true, value: await this.webSearch.search(args.query as string, args.count as number, signal) };
      }
      catch (error) {
        const code = error instanceof SearchError ? error.code : 'transport';
        return { outcome: code === 'cancelled' ? 'cancelled' : 'failed', released: true, value: { code, error: error instanceof SearchError ? error.message : 'Search could not complete.', retryable: ['transport', 'rate_limit', 'invalid_response'].includes(code) } };
      }
    }
    if (selfChangeToolNames.has(name)) {
      const candidates = new ChangeCandidates(this.directory, this.processes);
      try {
        if (!await authorizeResume()) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before self-change work.' } };
        signal.throwIfAborted();
        if (name === 'self_change_contract') {
          let checkout = await sourceCheckout(this.directory);
          if (!checkout || checkout === join(this.directory, 'development', 'checkout')) checkout = await ensureDevelopment(this.directory, this.processes, signal, authorizeResume);
          return { outcome: 'succeeded', released: true, value: {
            instructions: selfChangeContract, sourceCheckout: checkout, sourceInspection: await sourceInspection(this.directory, checkout, signal), taskWorkspace: files.root,
            buildEnvironment: { managed: join(this.directory, 'development'),
              dependencySetup: { command: 'node scripts/install-dependencies.mjs', reuseCommand: 'node scripts/install-dependencies.mjs --reuse', cwd: 'Each baseline or candidate worktree.' },
              dependencies: 'Run dependencySetup in each worktree before building. It installs locked packages, handles the shipped SQLite prebuild without Python/MSVC, runs normal setup for other dependencies, and validates native SQLite/vec, canvas, Esbuild and Electron. --reuse requires an unchanged setup receipt and validates the native dependencies again. Source and tools are bundled; no developer checkout is required.' },
            source: await runningSource(this.directory), personalSource: await new PersonalSource(this.directory).read(),
          } };
        }
        if (name === 'prepare_self_change') return { outcome: 'succeeded', released: true, value: await candidates.create(taskId, attemptId, args as Parameters<ChangeCandidates['create']>[2], signal, authorizeResume) };
        if (name === 'rebase_self_change') return { outcome: 'succeeded', released: true, value: await candidates.rebase(taskId, attemptId, args.id as string, signal, authorizeResume) };
        if (name === 'inspect_self_change') return { outcome: 'succeeded', released: true, value: await candidates.inspect(args.id as string) };
        if (name === 'qualify_self_change') return { outcome: 'succeeded', released: true, value: await candidates.qualify(args.id as string, signal, authorizeResume, args.commitMessage as ChangeCommitMessage | null | undefined) };
        if (name === 'stage_self_change') return { outcome: 'succeeded', released: true, value: await new RuntimeReleases(this.directory).stage(args.id as string, attemptId, args.packagePath as string, signal, authorizeResume, args.commitMessage as ChangeCommitMessage | null | undefined) };
        if (name === 'stage_engine_change') return { outcome: 'succeeded', released: true, value: await new EnginePackages(this.directory, this.processes).stage(args.id as string, attemptId, args.packagePath as string, signal, authorizeResume, args.commitMessage as ChangeCommitMessage | null | undefined) };
        if (name === 'request_engine_change') {
          if (args.target) await new EnginePackages(this.directory).verify(args.target as { id: string; hash: string }, signal);
          if (!await authorizeResume()) throw new Error('Stopped before requesting the engine change.');
          return { outcome: 'succeeded', released: true, value: await new EngineState(this.directory).request({ ...args, id: attemptId, taskId, createdAt: new Date().toISOString() } as RuntimeSwitch) };
        }
        if (name === 'runtime_state') {
          const releases = new RuntimeReleases(this.directory);
          return { outcome: 'succeeded', released: true, value: { selection: await releases.selection(), source: await runningSource(this.directory), desktop: await releases.desktopStatus(), switches: await releases.switches(), engines: await new EngineState(this.directory).status() } };
        }
        if (name === 'request_runtime_change') return { outcome: 'succeeded', released: true, value: await new RuntimeReleases(this.directory).request({ ...args, id: attemptId, taskId, createdAt: new Date().toISOString() } as RuntimeSwitch) };
        if (name === 'reassess_self_change') {
          const result = await candidates.reassess(taskId, args.id as string, attemptId, args as Parameters<ChangeCandidates['reassess']>[3], signal, authorizeResume);
          return { outcome: !result.released ? 'uncertain' : signal.aborted ? 'cancelled' : result.complete ? 'succeeded' : 'failed', released: result.released, value: result };
        }
        const evaluation = await candidates.evaluate(args.id as string, attemptId, args.side as 'baseline' | 'candidate', signal, authorizeResume);
        return { outcome: evaluation.outcome === 'passed' ? 'succeeded' : evaluation.outcome, released: evaluation.released, value: evaluation };
      } catch (error) {
        const released = !(error instanceof ChangeExecutionError) || error.released;
        return { outcome: !released ? 'uncertain' : signal.aborted ? 'cancelled' : 'failed', released,
          value: selfChangeRecovery(error, name) ?? { error: persistenceDetail(error, 'Self-change operation failed.') } };
      }
    }
    if (javascriptToolNames.has(name)) {
      const result = await this.javascript.execute(taskId, attemptId, name, args, files.root, signal, authorizeResume);
      return javaScriptExecution(result, name !== 'javascript');
    }
    if (name === 'exec_command') {
      const result = await this.shells.start(taskId, { attempt: attemptId, ...powershellCommand(args.cmd as string),
        cwd: files.root, environment: processEnvironment(this.directory) }, authorizeResume,
      { signal, yieldTimeMs: args.yield_time_ms as number | undefined });
      return shellExecution(result);
    }
    if (name === 'write_stdin') {
      this.shells.assertOwned(taskId, args.session_id as string);
      if (!await authorizeResume() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before shell control.' } };
      const result = args.cancel === true ? await this.shells.cancel(taskId, args.session_id as string)
        : await this.shells.write(taskId, args.session_id as string, args.chars as string ?? '', { signal, yieldTimeMs: args.yield_time_ms as number | undefined });
      return { ...shellExecution(result), released: true };
    }
    if (name === 'run_shell') {
      const result = await this.shells.start(taskId, { attempt: attemptId,
        ...powershellCommand(args.script as string), cwd: files.root,
        environment: processEnvironment(this.directory),
      }, authorizeResume, { signal, yieldTimeMs: 1000 });
      return shellExecution(result);
    }
    if (!await authorizeResume() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Stopped before dispatch.' } };
    let value: unknown;
    if (name === 'apply_patch') {
      try { value = await applyWorkspacePatch(files, args.patchText as string, signal, args.expectedHashes as Record<string, string | null> | undefined, authorizeResume); }
      catch (error) {
        if (!(error instanceof PatchRecoveryError)) throw error;
        return { outcome: 'uncertain', released: true, value: { error: error.message, code: 'patch_recovery_uncertain' } };
      }
    }
    else if (name === 'read_file') value = await files.read(args.path as string, { startLine: args.startLine as number | undefined, lineCount: args.lineCount as number | undefined });
    else if (name === 'edit_file') value = await files.edit(args.path as string, args.oldString as string, args.newString as string, signal, args.expectedHash as string | undefined);
    else if (name === 'inspect_file') value = await files.inspect(args.path as string, signal);
    else if (name === 'list_files') value = await files.list(args.path as string);
    else if (name === 'write_file') value = await files.write(args.path as string, args.text as string, args.expectedHash as string | null, signal);
    else if (name === 'report_task_progress') value = { text: args.text };
    else if (name === 'ask_owner') value = parseOwnerQuestion(args);
    else if (name === 'finish_task') {
      if(typeof args.summary!=='string')throw new Error('Research report references must be resolved by the coordinator before completion.');
      const pendingSwitch = (await new RuntimeReleases(this.directory).switches()).some(entry => entry.request.taskId === taskId && !entry.result);
      if (pendingSwitch) throw new Error('The runtime switch is still pending. Read runtime_state before reporting completion.');
      const engines = new EngineState(this.directory), changes = await engines.status();
      if ((await engines.requests()).some(request => request.taskId === taskId && changes.changes.some(change => change.id === request.id && change.status === 'pending'))) throw new Error('The executable update is still pending. Read runtime_state before reporting completion.');
      const references = args.files as FileReference[];
      for (const reference of references) await files.verifyLarge(reference, signal);
      value = { summary: args.summary, files: references, evidence: args.evidence, taskOutcome: args.outcome ?? 'completed', filesVerified: true, ...(args.recall ? { recall: args.recall } : {}) };
    } else throw new Error('Unavailable tool.');
    return { outcome: 'succeeded', released: true, value };
  }
}
