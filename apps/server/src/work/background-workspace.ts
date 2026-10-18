import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { join, basename, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { processEnvironment } from './process.ts';

export type BackgroundReply = { workspace: string; value: Record<string, unknown> };
type Pending = { resolve(value: BackgroundReply): void; reject(error: Error): void };
/** One desktop-bound worker owns the workspace. EOF, Stop and timeout release its entire process job. */
export class BackgroundWorkspace {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<string, Pending>();
  private queue: Promise<unknown> = Promise.resolve();
  private exited: Promise<void> = Promise.resolve();
  private closed = false;
  private workspace?: string;
  constructor(private readonly helper = join(__dirname, 'AdaBackground.exe'), private readonly timeoutMs = 10000, private readonly mode: 'private' | 'existing' = 'private') {}
  isClosed() { return this.closed; }
  private start() {
    if (this.closed) throw new Error('The private workspace is closed.');
    if (this.child) return this.child;
    const environment = processEnvironment(); delete environment.ELECTRON_RUN_AS_NODE;
    const child = spawn(this.helper, this.mode === 'existing' ? ['--existing'] : [], { windowsHide: true, stdio: 'pipe', env: environment });
    let stderr = '';
    this.child = child;
    this.exited = new Promise(resolve => {
      const finish = () => { this.closed = true; this.child = undefined; for (const request of this.pending.values()) request.reject(new Error('The private workspace ended. Its child processes were released. Effects before exit remain unknown.' + (stderr ? ` Helper error: ${stderr}` : ''))); this.pending.clear(); resolve(); };
      child.once('exit', finish); child.once('error', finish);
    });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      if (line.length > 24_000_000) { void this.close().catch(() => {}); return; }
      try {
        const reply = JSON.parse(line) as { id: string; ok: boolean; workspace: string; value: Record<string, unknown>; error?: string };
        const pending = this.pending.get(reply.id); if (!pending) return;
        this.pending.delete(reply.id);
        if (!reply.ok) pending.reject(new Error(reply.error ?? 'Private workspace operation failed.'));
        else { this.workspace = reply.workspace; pending.resolve({ workspace: reply.workspace, value: reply.value }); }
      } catch { void this.close().catch(() => {}); }
    });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString('utf8')).slice(0, 2000); });
    child.stdin.on('error', () => {});
    return child;
  }
  request(operation: string, args: Record<string, unknown> = {}, signal = new AbortController().signal): Promise<BackgroundReply> {
    const run = async () => {
      signal.throwIfAborted(); const child = this.start(), id = randomUUID();
      return new Promise<BackgroundReply>((resolve, reject) => {
        let timer: NodeJS.Timeout;
        const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); };
        const stop = () => { cleanup(); void this.close().catch(() => {}); reject(new Error('Private workspace operation stopped. Observe effects before retrying.')); };
        timer = setTimeout(stop, this.timeoutMs); signal.addEventListener('abort', stop, { once: true });
        this.pending.set(id, { resolve: value => { cleanup(); resolve(value); }, reject: error => { cleanup(); reject(error); } });
        child.stdin.write(JSON.stringify({ ...args, id, operation }) + '\n');
        if (signal.aborted) stop();
      });
    };
    const result = this.queue.then(run); this.queue = result.catch(() => {}); return result;
  }
  async launch(executable: string, arguments_: string[], cwd: string, profileRoot: string, signal?: AbortSignal) {
    const name = basename(executable).toLowerCase();
    if (name === 'discord.exe' || name === 'update.exe') throw new Error('Native Discord launch isolation is not qualified. Attach the existing Discord window and inspect its background controls. Use brief native screen interaction when needed. A browser version is the last resort.');
    let args = [...arguments_];
    if (['chrome.exe', 'msedge.exe'].includes(name)) {
      if (args.some(value => /^--(?:user-data-dir|profile-directory|remote-debugging)/i.test(value))) throw new Error('The private workspace supplies its own isolated browser profile.');
      const profile = join(resolve(profileRoot), `browser-${randomUUID()}`); await mkdir(profile, { recursive: true });
      args = [`--user-data-dir=${profile}`, '--no-first-run', ...args];
    }
    if (name === 'code.exe') {
      if (args.some(value => /^--(?:user-data-dir|extensions-dir|profile|reuse-window)(?:=|$)/i.test(value) || value === '-r'))
        throw new Error('The private workspace supplies a new VS Code profile and extensions directory. Attach an existing window to use its current session.');
      const profile = join(resolve(profileRoot), `code-${randomUUID()}`), extensions = join(profile, 'extensions');
      await mkdir(join(profile, 'User'), { recursive: true }); await mkdir(extensions);
      await writeFile(join(profile, 'User/settings.json'), JSON.stringify({ 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
        'workbench.startupEditor': 'none', 'editor.accessibilitySupport': 'on', 'chat.disableAIFeatures': true }));
      args = [`--user-data-dir=${profile}`, `--extensions-dir=${extensions}`, '--disable-extensions', '--new-window',
        '--disable-gpu', '--force-renderer-accessibility', ...args];
    }
    return this.request('launch', { executable: resolve(executable), arguments: args, cwd: resolve(cwd) }, signal);
  }
  async close() {
    this.closed = true;
    const child = this.child;
    if (child) {
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 4000);
      try { await this.exited; } finally { clearTimeout(timer); }
    }
    if (this.workspace?.startsWith('AdaWorkspace_')) {
      const id = this.workspace.replace(/^AdaWorkspace_/, '');
      const { stdout } = await promisify(execFile)(this.helper, ['--probe', id], { windowsHide: true, timeout: 5000, env: processEnvironment() });
      if (JSON.parse(stdout).released !== true) throw new Error('The private workspace process job has not confirmed cleanup.');
    }
  }
}
