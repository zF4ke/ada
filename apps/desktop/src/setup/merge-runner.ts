import { join } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import type { Connection, InputCommand } from '../../../../packages/protocol/src/index.ts';
import type { ModelState } from '../../../../packages/protocol/src/models.ts';
import type { WorkSnapshot, TaskProgress } from '../../../../packages/protocol/src/work.ts';
import { OwnedStdio } from '../../../server/src/work/owned-stdio.ts';
import { processEnvironment } from '../../../server/src/work/process.ts';
import { protectDataDirectory } from '../../../server/src/security/data-directory.ts';
import { installAda } from './install.ts';
import { createDataKey } from '../../../../packages/security/src/data-key.ts';
import type { ReportMergeProgress } from './merge-progress.ts';
import { requestMergeTask } from './merge-task.ts';

/** Setup owns the runner's Windows job. Closing Setup releases its tools too. */
export class SetupMergeRunner {
  private process?: OwnedStdio;
  private client?: OwnedStdio;
  private connection?: Connection;
  private taskId?: string;
  private starting?: Promise<void>;
  private home?: string;
  constructor(private readonly source: string, private readonly owner: string) {}
  async start(home: string, report: ReportMergeProgress = () => {}) {
    if (this.home && this.home !== home) throw new Error('A different source review already has a merge workspace.');
    this.home = home;
    return this.starting ??= this.launch(home, report).catch(error => { this.close(); this.starting = undefined; throw error; });
  }
  private async launch(home: string, report: ReportMergeProgress) {
    report({ stage: 'runtime', label: 'Preparing the merge runtime' });
    await protectDataDirectory(home);
    const key = await createDataKey(home); key.fill(0);
    const retainedApp = join(home, 'app');
    if (!await stat(join(retainedApp, 'Ada.exe')).then(() => true, () => false)) await installAda(this.source, home, (percent, label) => report({ stage: 'runtime', label: label === 'Copying Ada' ? 'Copying the merge runtime' : 'Preparing the merge runtime', percent }));
    report({ stage: 'runtime', label: 'Checking the retained merge runtime' });
    const identity = 'resources/server/runtime.json';
    if (!(await readFile(join(retainedApp, identity))).equals(await readFile(join(this.source, identity)))) throw new Error('The retained merge runtime differs from this installer. Its work was preserved.');
    const runtime = join(retainedApp, 'resources', 'server');
    report({ stage: 'workspace', label: 'Starting the merge workspace' });
    return new Promise<void>((accept, reject) => {
      const child = this.process = new OwnedStdio({ executable: join(runtime, 'node.exe'), arguments: [join(runtime, 'setup-merge-worker.cjs'), this.owner, home], cwd: runtime,
        env: processEnvironment(home, runtime) }, join(runtime, 'AdaJob.exe'));
      let pending = '', ready = false;
      const timer = setTimeout(() => { child.kill(); reject(new Error('The merge workspace took too long to start. Retry to use the retained source.')); }, 90000);
      child.stdin.on('error', () => {}); child.stderr.resume();
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', () => { this.connection = undefined; this.starting = undefined; this.process = undefined; if (!ready) { clearTimeout(timer); reject(new Error('The merge workspace closed before it was ready.')); } });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        pending += chunk;
        if (pending.length > 100000) { child.kill(); clearTimeout(timer); reject(new Error('Invalid merge workspace response.')); return; }
        let newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
          let value;
          try { value = JSON.parse(line); } catch { continue; }
          if (value.kind === 'progress' && typeof value.label === 'string') report({ stage: 'workspace', label: value.label });
          if (value.kind === 'failed') { clearTimeout(timer); reject(new Error(value.error)); }
          if (value.kind === 'ready') { ready = true; clearTimeout(timer); this.connection = value.connection; accept(); }
        }
      });
    });
  }
  private async request<T>(path: string, body?: unknown): Promise<T> {
    if (!this.connection) throw new Error('The merge workspace is closed. Retry Merge with Ada to reopen it.');
    const response = await fetch(`http://127.0.0.1:${this.connection.port}${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${this.connection.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('The merge workspace could not complete that request.');
    return response.json() as Promise<T>;
  }
  async merge(command: InputCommand) {
    const state = await this.request<ModelState>('/v1/models');
    if (!state.configured) return { configured: false, commandId: command.commandId };
    this.taskId = command.commandId;
    await requestMergeTask(command, state.configuration.selected, (path, body) => this.request(path, body));
    return { configured: true, commandId: command.commandId };
  }
  async status() {
    const snapshot = await this.request<WorkSnapshot>('/v1/tasks');
    const task = snapshot.tasks.find(task => task.id === this.taskId);
    const progress = task ? await this.request<TaskProgress>(`/v1/tasks/progress?id=${task.id}`) : [];
    return { task, progress, home: this.home };
  }
  open() {
    if (!this.home || !this.connection) throw new Error('Start the merge workspace first.');
    if (this.client) return;
    const retainedApp = join(this.home, 'app'), runtime = join(retainedApp, 'resources', 'server');
    const client = this.client = new OwnedStdio({ executable: join(retainedApp, 'Ada.exe'), arguments: ['--show-after-setup'], cwd: retainedApp,
      env: processEnvironment(this.home, runtime) }, join(runtime, 'AdaJob.exe'));
    client.stdout.resume(); client.stderr.resume(); client.stdin.on('error', () => {});
    client.on('error', () => { this.client = undefined; }); client.on('close', () => { this.client = undefined; });
  }
  close() { this.client?.kill(); this.process?.kill(); this.connection = undefined; }
  async stop() {
    const jobs = [this.client, this.process].filter((job): job is OwnedStdio => Boolean(job));
    await Promise.all(jobs.map(job => new Promise<void>(resolve => { job.once('close', resolve); job.kill(); })));
    this.client = undefined; this.process = undefined; this.starting = undefined; this.connection = undefined;
  }
}
