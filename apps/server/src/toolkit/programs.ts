import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Persistence } from '../persistence.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';
import type { ToolkitBundle, ToolkitResponse } from '../../../../packages/protocol/src/toolkit.ts';
import { KnowledgeAssets } from '../knowledge/assets.ts';
import { WorkspaceFiles } from '../work/files.ts';
import { WindowsProcess, type ProcessOutcome } from '../work/process.ts';
import contract from '../../../../resources/prompts/toolkit-development.md';
import { validateManifest, validateInput, validateResponse, sameToolkitResponse } from './manifest.ts';
import { createToolkitRun, removeToolkitRun } from './runs.ts';

class ExecutionError extends Error {
  constructor(readonly execution: ProcessOutcome) { super(execution.error ?? 'Toolkit execution did not complete with a verifiable result.'); }
}
class CheckError extends Error {
  constructor(readonly check: { name: string; expected: ToolkitResponse; actual: ToolkitResponse }) { super(`Toolkit check failed: ${check.name}`); }
}

export class ToolkitPrograms {
  constructor(private readonly directory: string, private readonly processes: Pick<WindowsProcess, 'run'> = new WindowsProcess()) {}
  async catalog(persistence: Persistence) {
    const active = [];
    for (const release of await persistence.toolkit('list')) {
      const state = await persistence.toolkit('state', release.application);
      if (state?.releaseId !== release.id) continue;
      const { manifest } = await this.bundle(persistence, release.id);
      active.push({ ...state, name: manifest.name, purpose: manifest.purpose, version: manifest.version, actions: manifest.actions, stateSchema: manifest.stateSchema, hasView: Boolean(manifest.view) });
    }
    return active;
  }
  async view(persistence: Persistence, application: string, releaseId: string) {
    const current = await persistence.toolkit('state', application);
    if (current?.releaseId !== releaseId) throw new Error('This application version is no longer active.');
    const bundle = await this.bundle(persistence, releaseId), html = bundle.files.find(file => file.path === bundle.manifest.view?.entry)?.text;
    if (html === undefined || Buffer.byteLength(html) > 2_000_000) throw new Error('This application has no available view.');
    return { html, releaseId };
  }
  private async bundle(persistence: Persistence, releaseId: string): Promise<ToolkitBundle> {
    const release = await persistence.toolkit('release', releaseId);
    const record = release && await persistence.knowledge('inspect', release.recordId, release.revisionId);
    if (record?.content.kind !== 'asset' || record.content.mediaType !== 'application/vnd.ada.toolkit+json') throw new Error('This toolkit version is unavailable.');
    const bytes = await new KnowledgeAssets(this.directory, persistence).read(record.content.hash, record.content.bytes);
    const bundle = JSON.parse(bytes.toString('utf8')) as ToolkitBundle;
    bundle.manifest = validateManifest(bundle.manifest);
    if (!Array.isArray(bundle.files) || bundle.files.length !== bundle.manifest.files.length || bundle.files.some((file, index) => !file || file.path !== bundle.manifest.files[index] || typeof file.text !== 'string')) throw new Error('Toolkit files do not match their manifest.');
    if (bundle.manifest.id !== release!.application || bundle.manifest.version !== release!.version) throw new Error('Toolkit artifact identity does not match its release.');
    return bundle;
  }
  private async invoke(taskId: string, attemptId: string, bundle: ToolkitBundle, input: { action: string; input: unknown; state: unknown; revision: number }, signal: AbortSignal, authorize: () => Promise<boolean>) {
    validateInput(bundle.manifest, input.action, input.input, input.state);
    const run = await createToolkitRun(this.directory, taskId, attemptId), path = run.path, files = new WorkspaceFiles(path);
    await files.initialize();
    let released = true;
    try {
      for (const file of bundle.files) await files.write(file.path, file.text, null, signal);
      const entry = await files.path(bundle.manifest.entry);
      released = false;
      const result = await this.processes.run({ attempt: run.id, executable: process.execPath, arguments: [entry], cwd: path,
        input: Buffer.from(JSON.stringify({ protocol: 1, ...input })) }, signal, authorize).catch(error => {
          throw new ExecutionError({ outcome: 'uncertain', started: false, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false,
            error: error instanceof Error ? error.message : 'Toolkit process ownership is unknown.' });
        });
      released = result.released;
      if (!result.released || result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated) throw new ExecutionError(result);
      let value: unknown;
      try { value = JSON.parse(result.stdout); } catch { throw new Error('The toolkit must return one JSON response on stdout.'); }
      return validateResponse(bundle.manifest, input.action, value);
    } finally {
      if (released) await removeToolkitRun(this.directory, taskId, run.id);
    }
  }
  async execute(persistence: Persistence, claim: TaskClaim, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal) {
    let dispatched = false;
    const authorize = async () => {
      if (signal.aborted) return false;
      await persistence.work('markSent', claim, attemptId); dispatched = true; return !signal.aborted;
    };
    try {
      signal.throwIfAborted();
      if (name === 'register_toolkit') {
        const workspace = new WorkspaceFiles(join(this.directory, 'workspaces', claim.taskId));
        const manifest = validateManifest(JSON.parse((await workspace.read(args.manifestPath as string)).text));
        const current = await persistence.toolkit('state', manifest.id);
        if ((current?.revision ?? null) !== args.expectedRevision) throw new Error('Application state changed. Read its current revision before registering.');
        const files = await Promise.all(manifest.files.map(async path => ({ path, text: (await workspace.read(path)).text })));
        const bundle = { manifest, files }, bytes = Buffer.from(JSON.stringify(bundle));
        if (bytes.length > 16_000_000) throw new Error('Bundle this toolkit into an artifact smaller than 16 MB.');
        if (manifest.view && Buffer.byteLength(files.find(file => file.path === manifest.view!.entry)!.text) > 2_000_000) throw new Error('Bundle the application view into an HTML file smaller than 2 MB.');
        const checks: { name: string; actual: ToolkitResponse }[] = [];
        for (const check of manifest.checks) {
          const actual = await this.invoke(claim.taskId, attemptId, bundle, { action: check.action, input: check.input, state: check.state, revision: 0 }, signal, authorize);
          if (!sameToolkitResponse(check.expected, actual)) throw new CheckError({ name: check.name, expected: check.expected, actual });
          checks.push({ name: check.name, actual });
        }
        const asset = await new KnowledgeAssets(this.directory, persistence).stage(bytes);
        signal.throwIfAborted();
        return await persistence.toolkit('register', claim, attemptId, manifest, asset, checks);
      }
      await authorize(); signal.throwIfAborted();
      let value: unknown;
      if (name === 'toolkit_contract') {
        value = { instructions: contract };
      } else if (name === 'list_toolkit') {
        value = await Promise.all((await persistence.toolkit('list')).map(async release => {
          const { manifest } = await this.bundle(persistence, release.id);
          const state = await persistence.toolkit('state', release.application);
          return { ...release, name: manifest.name, purpose: manifest.purpose, active: state?.releaseId === release.id, actions: manifest.actions };
        }));
      } else if (name === 'toolkit_state') {
        const state = await persistence.toolkit('state', args.application as string);
        if (!state) throw new Error('This application is unavailable.');
        const { manifest } = await this.bundle(persistence, state.releaseId);
        value = { ...state, actions: manifest.actions, events: await persistence.toolkit('events', state.application, args.after as number | undefined) };
      } else if (name === 'toolkit_action') {
        const state = await persistence.toolkit('state', args.application as string);
        if (!state || state.releaseId !== args.releaseId || state.revision !== args.expectedRevision) throw new Error('Application state changed. Read it again before issuing an action.');
        const bundle = await this.bundle(persistence, state.releaseId);
        const response = await this.invoke(claim.taskId, attemptId, bundle, { action: args.action as string, input: args.input, state: state.state, revision: state.revision }, signal, authorize);
        signal.throwIfAborted();
        return await persistence.toolkit('commit', claim, attemptId, bundle.manifest, { releaseId: state.releaseId, revision: state.revision }, args.action as string, response);
      } else if (name === 'restore_toolkit') {
        const { manifest } = await this.bundle(persistence, args.releaseId as string);
        signal.throwIfAborted();
        return await persistence.toolkit('restore', claim, attemptId, manifest);
      } else throw new Error('Unknown toolkit operation.');
      return await persistence.work('observe', { id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: value });
    } catch (error) {
      return persistence.work('observe', { id: randomUUID(), attemptId,
        outcome: error instanceof ExecutionError && !error.execution.released ? 'uncertain' : signal.aborted ? 'cancelled' : 'failed', released: error instanceof ExecutionError ? error.execution.released : true,
        result: { error: error instanceof Error ? error.message : 'Toolkit operation failed.', ...(dispatched ? { dispatched: true } : {}), ...(error instanceof ExecutionError ? { execution: error.execution } : {}), ...(error instanceof CheckError ? { check: error.check } : {}) } });
    }
  }
}
