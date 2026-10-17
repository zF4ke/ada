import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { OwnedStdio } from './owned-stdio.ts';

export type ScreenFeedbackView = {
  phase: 'thinking' | 'viewing' | 'acting' | 'waiting';
  bounds: { left: number; top: number; right: number; bottom: number };
  point?: { x: number; y: number };
};
export interface ScreenFeedback {
  show(taskId: string, view: ScreenFeedbackView): Promise<void>;
  taskState(taskId: string, running: boolean, waiting: boolean): Promise<void>;
  retainOnly(taskIds: Set<string>): Promise<void>;
  close(): Promise<void>;
}

export interface ScreenIndicator { render(view: ScreenFeedbackView | undefined): Promise<void> }

/** One owned overlay follows the most recently used computer task. */
export class ScreenActivity implements ScreenFeedback {
  private readonly views = new Map<string, ScreenFeedbackView>();
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly indicator: ScreenIndicator) {}
  private render() {
    const views = [...this.views.values()];
    const view = views.filter(value => value.phase !== 'waiting').at(-1) ?? views.at(-1);
    const result = this.queue.then(() => this.indicator.render(view));
    this.queue = result.catch(() => {});
    return result;
  }
  async show(taskId: string, view: ScreenFeedbackView) {
    this.views.delete(taskId); this.views.set(taskId, view);
    try { await this.render(); }
    catch (error) { if (this.views.get(taskId) === view) this.views.delete(taskId); throw error; }
  }
  async taskState(taskId: string, running: boolean, waiting: boolean) {
    const view = this.views.get(taskId);
    if (!view) return;
    if (!running) this.views.delete(taskId);
    else this.views.set(taskId, { ...view, phase: waiting ? 'waiting' : 'thinking', point: undefined });
    await this.render();
  }
  async retainOnly(ids: Set<string>) {
    let changed = false;
    for (const id of this.views.keys()) if (!ids.has(id)) { this.views.delete(id); changed = true; }
    if (changed) await this.render();
  }
  async close() { this.views.clear(); await this.render(); }
}

/** The helper's session mode only draws feedback. It cannot dispatch input. */
export class NativeScreenIndicator implements ScreenIndicator {
  private host: OwnedStdio | undefined;
  private closed: Promise<void> | undefined;
  private pending: { id: string; resolve: () => void; reject: (error: Error) => void } | undefined;
  constructor(private readonly helper: string) {}
  async render(view: ScreenFeedbackView | undefined) {
    if (!view) { await this.stop(); return; }
    if (!this.host) {
      const host = this.host = new OwnedStdio({ executable: this.helper, arguments: ['--indicator-session'], cwd: dirname(this.helper) });
      this.closed = new Promise(resolve => host.once('close', resolve));
      let buffer = '';
      host.stdout.setEncoding('utf8'); host.stderr.resume();
      host.stdout.on('data', (chunk: string) => {
        if (this.host !== host) return;
        buffer += chunk;
        if (buffer.length > 4096) { host.kill(); return; }
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          try {
            const result = JSON.parse(line) as { id?: string; visible?: boolean; error?: string };
            if (result.id !== this.pending?.id) throw new Error('Unexpected computer-use feedback response.');
            if (result.visible !== true) this.pending?.reject(new Error(result.error ?? 'Computer-use feedback is unavailable.'));
            else this.pending?.resolve();
          } catch { this.pending?.reject(new Error('Invalid computer-use feedback response.')); host.kill(); }
        }
      });
      const fail = () => { if (this.host === host) { this.pending?.reject(new Error('Computer-use feedback stopped.')); this.host = undefined; host.kill(); } };
      host.on('error', fail); host.once('close', fail); host.stdin.on('error', fail);
    }
    const host = this.host, id = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.pending = { id, resolve, reject };
        timer = setTimeout(() => reject(new Error('Computer-use feedback did not become visible.')), 2000);
        host.stdin.write(JSON.stringify({ id, ...view }) + '\n');
      });
    } catch (error) { await this.stop(); throw error; }
    finally { clearTimeout(timer); this.pending = undefined; }
  }
  private async stop() {
    const host = this.host;
    if (!host) return;
    this.host = undefined;
    const closed = this.closed;
    host.stdin.end();
    const timer = setTimeout(() => host.kill(), 1500);
    try { await closed; } finally { clearTimeout(timer); }
  }
}
