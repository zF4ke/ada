import { access, lstat } from 'node:fs/promises';
import { isAbsolute, relative, delimiter, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AdaUpdate } from '../../../../packages/protocol/src/updates.ts';
import { WindowsProcess, processEnvironment, type ProcessRequest, type ProcessOutcome } from '../../../server/src/work/process.ts';
import { validVersion } from '../../../../packages/plugins/src/semver.ts';

export class GitHubUpdateAccessError extends Error {
  constructor() { super('Private Ada releases need GitHub CLI access. Install GitHub CLI and sign in with gh auth login on this PC.'); }
}
export type GitHubReleaseAccess = {
  releases(signal: AbortSignal): Promise<unknown>;
  download(update: AdaUpdate, target: string, signal: AbortSignal, progress: (bytes: number) => void): Promise<void>;
};
type Options = { directory: string; runtimeDirectory: string; executable?: string; run?: (request: ProcessRequest, signal: AbortSignal) => Promise<ProcessOutcome> };

/** Use the existing CLI account. Never request, copy or persist an access token. */
export class GitHubReleaseClient implements GitHubReleaseAccess {
  constructor(private readonly options: Options) {}
  private async executable() {
    if (this.options.executable) return resolve(this.options.executable);
    const environment = processEnvironment(this.options.directory, this.options.runtimeDirectory);
    const path = Object.entries(environment).find(([name]) => name.toLowerCase() === 'path')?.[1] ?? '';
    for (const part of path.split(delimiter)) {
      const file = resolve(part.replace(/^"|"$/g, ''), 'gh.exe');
      try { await access(file); return file; } catch { /* Continue through the configured PATH. */ }
    }
    throw new GitHubUpdateAccessError();
  }
  private async run(arguments_: string[], signal: AbortSignal) {
    const environment = { ...processEnvironment(this.options.directory, this.options.runtimeDirectory), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' };
    const processes = new WindowsProcess(join(this.options.runtimeDirectory, 'AdaJob.exe'), 2 * 1024 * 1024);
    const request = { attempt: randomUUID(), executable: await this.executable(), arguments: arguments_, cwd: resolve(this.options.directory), environment };
    const result = await (this.options.run?.(request, signal) ?? processes.run(request, signal, async () => !signal.aborted));
    if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) throw new GitHubUpdateAccessError();
    return result.stdout;
  }
  async releases(signal: AbortSignal) {
    try {
      const reading = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      return JSON.parse(await this.run(['api', 'repos/zF4ke/ada/releases?per_page=30', '--method', 'GET', '--hostname', 'github.com'], reading)) as unknown;
    } catch (error) { if (signal.aborted) throw error; throw new GitHubUpdateAccessError(); }
  }
  async download(update: AdaUpdate, target: string, signal: AbortSignal, progress: (bytes: number) => void) {
    const controller = new AbortController(), reading = AbortSignal.any([signal, controller.signal]);
    let oversize = false, polling = false, settled = false;
    const observe = async () => {
      if (polling || settled || reading.aborted) return; polling = true;
      try {
        const value = await lstat(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
        if (settled || reading.aborted) return;
        if (value) {
          if (!value.isFile() || value.isSymbolicLink() || value.size > update.bytes) { oversize = true; controller.abort(); }
          else progress(value.size);
        }
      } finally { polling = false; }
    };
    const timer = setInterval(() => { void observe().catch(() => controller.abort()); }, 150); timer.unref();
    try {
      const local = relative(resolve(this.options.directory, 'updates'), resolve(target)), parts = local.split(/[\\/]/);
      if (isAbsolute(local) || parts.length !== 2 || !/^incoming-[A-Za-z0-9]+$/.test(parts[0]!) || parts[1] !== update.filename || !validVersion(update.version) || ![update.version, 'v' + update.version].includes(update.tag) || update.filename !== `Ada-Setup-${update.version}.exe`) throw new Error('Use a dedicated update download folder.');
      try { await this.run(['release', 'download', update.tag, '--repo', 'https://github.com/zF4ke/ada', '--pattern', update.filename, '--output', target], reading); }
      catch (error) { if (oversize) throw new Error('The installer exceeded its verified size.'); throw error; }
      await observe();
      if (oversize) throw new Error('The installer exceeded its verified size.');
      signal.throwIfAborted();
    } finally { settled = true; clearInterval(timer); }
  }
}
