import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { OwnedProcess, ProcessOutcome, WindowsProcess } from '../process.ts';
import { javascriptPolicy as policy, type JavaScriptError, type JavaScriptItem, type JavaScriptResult, type WorkerEvent } from './protocol.ts';

type Cell = { id: string; state: NonNullable<JavaScriptResult['cell']>['state']; items: JavaScriptItem[]; delivered: number;
  bytes: number; omittedBytes: number; error?: JavaScriptError; done: Promise<void>; resolve: () => void; timer: ReturnType<typeof setTimeout> };
export type JavaScriptHost = { processes: Pick<WindowsProcess, 'start' | 'probeReleased'>; workerPath: string; nodeBinary: string; environment: Record<string, string> };
const uuid = (value: string) => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

/** One Node process owns the real lexical state. No evaluation is replayed after loss. */
export class JavaScriptSession {
  readonly process: OwnedProcess;
  readonly done: Promise<ProcessOutcome>;
  readonly cells = new Map<string, Cell>();
  private readonly abort = new AbortController();
  private readonly token = randomUUID();
  private readonly workerReady: Promise<void>;
  private readyResolve!: () => void;
  private buffer = '';
  private protocolBytes = 0;
  private background: JavaScriptItem[] = [];
  private backgroundBytes = 0;
  private backgroundOmittedBytes = 0;
  private outcome?: ProcessOutcome;
  private reason?: string;
  private cleanupConfirmed = false;
  private pending?: Cell;

  constructor(readonly taskId: string, readonly id: string, readonly workspace: string, host: JavaScriptHost, authorize: () => Promise<boolean>) {
    this.workerReady = new Promise(resolve => { this.readyResolve = resolve; });
    this.process = host.processes.start({ attempt: id, executable: host.nodeBinary, arguments: [host.workerPath, this.token, id],
      cwd: workspace, environment: host.environment, duplex: true, outputRetention: 'none' }, this.abort.signal, authorize,
    (channel, text) => this.receive(channel, text));
    this.done = this.process.done.then(outcome => {
      this.outcome = outcome; this.cleanupConfirmed = outcome.released;
      this.reason ??= outcome.error ?? (outcome.outcome === 'cancelled' ? 'The owned JavaScript process was cancelled. Variables were discarded.'
        : 'The JavaScript worker exited. Variables were discarded; external effects may have occurred.');
      if (this.pending) this.finish(this.pending, this.abort.signal.aborted ? 'cancelled' : 'failed', { name: 'WorkerClosed', message: this.reason });
      this.readyResolve(); return outcome;
    });
  }
  get running() { return !this.outcome && !this.abort.signal.aborted; }
  get owned() { return !this.outcome || !this.outcome.released; }
  get busy() { return Boolean(this.pending); }
  async ready(signal: AbortSignal) {
    const timer = new AbortController();
    try {
      await Promise.race([this.workerReady, this.done, delay(10_000, undefined, { signal: timer.signal }).then(() => this.stop('The JavaScript worker did not become ready. No code was replayed.'), () => {})]);
      signal.throwIfAborted();
      if (!this.running) throw new Error(this.reason ?? 'The JavaScript worker could not start.');
    } finally { timer.abort(); }
  }
  evaluate(id: string, code: string, timeoutMs: number) {
    if (!this.running || this.pending) throw new Error('Poll the running JavaScript cell before evaluating more code, or reset the session.');
    if (!uuid(id) || this.cells.has(id)) throw new Error('JavaScript cell identity was already used. Read its retained operation instead of replaying it.');
    if (this.cells.size >= policy.maximumCells) throw new Error('This JavaScript session reached its cell limit. Reset it explicitly before creating another session.');
    let resolve!: () => void;
    const done = new Promise<void>(complete => { resolve = complete; });
    const cell: Cell = { id, state: 'running', items: [], delivered: 0, bytes: 0, omittedBytes: 0, done, resolve,
      timer: setTimeout(() => { void this.stop(`The JavaScript cell exceeded ${timeoutMs} ms. Its worker and variables were discarded; effects may have occurred.`); }, timeoutMs) };
    this.cells.set(id, cell); this.pending = cell;
    try { this.process.write(JSON.stringify({ cellId: id, code }) + '\n'); }
    catch (error) { clearTimeout(cell.timer); this.pending = undefined; this.cells.delete(id); throw error; }
  }
  async read(cellId: string, yieldMs: number, signal: AbortSignal, all = false, poll = false): Promise<JavaScriptResult> {
    const cell = this.cells.get(cellId);
    if (!cell) throw new Error('This JavaScript cell is unavailable in the selected session. Server restart does not restore variables.');
    const cancel = () => { void this.stop('The owner stopped JavaScript execution. Variables were discarded.'); };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    const timer = new AbortController();
    try {
      const wait = poll ? cell.items.length > cell.delivered || this.background.length ? 0 : Math.max(1_000, yieldMs) : yieldMs;
      if (cell.state === 'running') await Promise.race([cell.done, delay(wait, undefined, { signal: timer.signal }).catch(() => {})]);
      if (signal.aborted) await this.done;
      const items = cell.items.slice(all ? 0 : cell.delivered);
      if (!all) cell.delivered = cell.items.length;
      const background = all ? [] : this.background.splice(0);
      const backgroundOmittedBytes = all ? 0 : this.backgroundOmittedBytes;
      if (!all) this.backgroundBytes = 0;
      if (!all) this.backgroundOmittedBytes = 0;
      return { session: { id: this.id, state: this.running ? 'running' : 'closed', variablesRetained: this.running },
        cell: { id: cell.id, state: cell.state, omittedBytes: cell.omittedBytes, ...(cell.error ? { error: cell.error } : {}) },
        items, background, backgroundOmittedBytes, released: cell.state !== 'running' && (this.running || this.cleanupConfirmed), effectMayHaveOccurred: true,
        ...(!this.running && this.reason ? { resetReason: this.reason } : {}), goalVerified: false };
    } finally { timer.abort(); signal.removeEventListener('abort', cancel); }
  }
  async terminal(cellId: string) {
    const cell = this.cells.get(cellId);
    if (!cell) throw new Error('The JavaScript cell is unavailable.');
    await cell.done;
    return this.read(cellId, 0, new AbortController().signal, true);
  }
  async stop(reason: string): Promise<JavaScriptResult> {
    this.reason = reason;
    this.abort.abort();
    const outcome = await this.done;
    return { session: { id: this.id, state: 'closed', variablesRetained: false }, cell: null, items: [], background: [], backgroundOmittedBytes: 0,
      released: outcome.released, effectMayHaveOccurred: outcome.started, resetReason: this.reason, goalVerified: false };
  }
  private finish(cell: Cell, state: Cell['state'], error?: JavaScriptError) {
    cell.state = state; cell.error = error; clearTimeout(cell.timer);
    if (this.pending === cell) this.pending = undefined;
    cell.resolve();
  }
  private receive(channel: 'stdout' | 'stderr', text: string) {
    if (channel === 'stderr') { if (text) this.keep(null, { kind: 'stderr', text: text.slice(0, policy.outputBytes) }); return; }
    this.protocolBytes += Buffer.byteLength(text);
    if (this.protocolBytes > policy.sessionProtocolBytes) { void this.stop('The JavaScript session exceeded its bounded protocol output. Variables were discarded.'); return; }
    this.buffer += text;
    if (this.buffer.length > 256_000) { void this.stop('The JavaScript worker returned an oversized protocol frame. Variables were discarded.'); this.buffer = ''; return; }
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
      let event: WorkerEvent;
      try { event = JSON.parse(line); }
      catch { void this.stop('The JavaScript worker returned invalid protocol output. Variables were discarded.'); return; }
      if (event.token !== this.token) { void this.stop('The JavaScript worker output could not be attributed to this session. Variables were discarded.'); return; }
      if (event.kind === 'ready') this.readyResolve();
      else if (event.kind === 'item' && this.validItem(event.item)) this.keep(event.cellId, event.item);
      else if (event.kind === 'done' && event.cellId === this.pending?.id && ['completed', 'failed'].includes(event.state) && Number.isSafeInteger(event.omittedBytes) && event.omittedBytes >= 0) {
        this.pending.omittedBytes += event.omittedBytes;
        if (Number.isSafeInteger(event.backgroundOmittedBytes) && event.backgroundOmittedBytes >= 0) this.backgroundOmittedBytes += event.backgroundOmittedBytes;
        this.finish(this.pending, event.state, event.error);
      } else { void this.stop('The JavaScript worker returned an unexpected protocol event. Variables were discarded.'); return; }
    }
  }
  private keep(cellId: string | null, item: JavaScriptItem) {
    if (cellId !== null && this.pending?.id === cellId) {
      // Account metadata as well as text, so repeated tiny output calls are bounded.
      const size = Buffer.byteLength(JSON.stringify(item));
      if (this.pending.bytes + size <= policy.outputBytes * 2 && this.pending.items.length < 512) { this.pending.items.push(item); this.pending.bytes += size; }
      else this.pending.omittedBytes += size;
    } else {
      const size = Buffer.byteLength(JSON.stringify(item));
      if (this.backgroundBytes + size > policy.outputBytes * 2 || this.background.length >= 256) { this.backgroundOmittedBytes += size; return; }
      this.backgroundBytes += size; this.background.push(item);
    }
  }
  private validItem(item: JavaScriptItem): boolean {
    if (!item || typeof item !== 'object') return false;
    if (['stdout', 'stderr', 'text', 'result'].includes(item.kind)) return 'text' in item && typeof item.text === 'string' && item.text.length <= policy.outputBytes;
    return item.kind === 'image' && typeof item.path === 'string' && item.path.startsWith(`.ada-javascript/${this.id}/images/`) &&
      /^\.ada-javascript\/[a-f0-9-]+\/images\/[a-f0-9-]+\.(png|jpg|gif|webp)$/.test(item.path) &&
      /^[a-f0-9]{64}$/.test(item.hash) && Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= policy.imageBytes &&
      ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(item.mediaType);
  }
}
