import { setTimeout as delay } from 'node:timers/promises';
import type { OwnedProcess, ProcessOutcome, ProcessRequest } from './process.ts';
import { WindowsProcess } from './process.ts';

export const shellSessionPolicy = { initialYieldMs: 10_000, pollYieldMs: 5_000, inputYieldMs: 250,
  minimumEmptyYieldMs: 5_000, maxYieldMs: 30_000, outputCharacters: 16_000 } as const;
export type ShellSessionResult = ProcessOutcome & { session: { id: string; state: 'running' | ProcessOutcome['outcome'] }; hasMoreOutput: boolean };
type Session = { taskId: string; process: OwnedProcess; abort: AbortController; done: Promise<ProcessOutcome>; terminal?: ProcessOutcome; stdout: number; stderr: number };
type WaitOptions = { yieldTimeMs?: number; signal?: AbortSignal };
function yieldTime(milliseconds: number) {
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || milliseconds > shellSessionPolicy.maxYieldMs) throw new Error('Invalid shell yield time.');
  return milliseconds;
}

/** Retains the owned Windows job between tool calls. Live results never claim release. */
export class ShellSessions {
  private readonly sessions = new Map<string, Session>();
  private closed = false;
  constructor(private readonly processes: Pick<WindowsProcess, 'start'> = new WindowsProcess()) {}
  hasTask(taskId: string) { return [...this.sessions.values()].some(session => session.taskId === taskId && !session.terminal); }
  taskIds() { return [...new Set([...this.sessions.values()].filter(session => !session.terminal).map(session => session.taskId))]; }
  assertOwned(taskId: string, id: string) { this.get(taskId, id); }
  retain(taskIds: Set<string>) {
    for (const [id, session] of this.sessions) if (session.terminal && !taskIds.has(session.taskId)) this.sessions.delete(id);
  }

  async start(taskId: string, request: ProcessRequest, authorizeResume: () => Promise<boolean>, options: WaitOptions = {}): Promise<ShellSessionResult> {
    if (this.closed || this.sessions.has(request.attempt)) throw new Error('Shell session cannot be launched.');
    yieldTime(options.yieldTimeMs ?? shellSessionPolicy.initialYieldMs);
    const abort = new AbortController(), process = this.processes.start({ ...request, duplex: true }, abort.signal, authorizeResume);
    const session: Session = { taskId, process, abort, done: process.done, stdout: 0, stderr: 0 };
    this.sessions.set(request.attempt, session);
    session.done = process.done.then(result => { session.terminal = result; return result; });
    const cancel = () => abort.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    try {
      await process.ready;
      return await this.read(request.attempt, session, { ...options, yieldTimeMs: options.yieldTimeMs ?? shellSessionPolicy.initialYieldMs });
    } finally { options.signal?.removeEventListener('abort', cancel); }
  }

  async write(taskId: string, id: string, chars: string, options: WaitOptions = {}): Promise<ShellSessionResult> {
    const session = this.get(taskId, id);
    const requested = yieldTime(options.yieldTimeMs ?? (chars ? shellSessionPolicy.inputYieldMs : shellSessionPolicy.pollYieldMs));
    // As in Codex, empty polls wait for evidence. Buffered output and completed jobs
    // are immediately readable; actual stdin keeps its short interactive yield.
    const buffered = session.process.snapshot();
    const available = buffered.stdout.length > session.stdout || buffered.stderr.length > session.stderr;
    const yieldTimeMs = session.terminal ? 0 : chars ? requested : available ? 0 : Math.max(shellSessionPolicy.minimumEmptyYieldMs, requested);
    if (options.signal?.aborted) session.abort.abort();
    else if (chars) session.process.write(chars);
    return this.read(id, session, { ...options, yieldTimeMs });
  }

  async terminal(taskId: string, id: string): Promise<ShellSessionResult> {
    const session = this.get(taskId, id), result = await session.done;
    return { ...result, session: { id, state: result.outcome }, hasMoreOutput: false };
  }

  async cancel(taskId: string, id: string): Promise<ShellSessionResult> {
    const session = this.get(taskId, id);
    if (!session.terminal) session.abort.abort();
    return this.terminal(taskId, id);
  }

  async cancelTask(taskId: string): Promise<void> {
    const sessions = [...this.sessions.values()].filter(session => session.taskId === taskId);
    for (const session of sessions) if (!session.terminal) session.abort.abort();
    await Promise.all(sessions.map(session => session.done));
  }
  async cancelAll(): Promise<void> {
    for (const session of this.sessions.values()) if (!session.terminal) session.abort.abort();
    await Promise.all([...this.sessions.values()].map(session => session.done));
  }
  async close(): Promise<void> {
    this.closed = true;
    await this.cancelAll();
    this.sessions.clear();
  }
  private get(taskId: string, id: string) {
    const session = this.sessions.get(id);
    if (!session || session.taskId !== taskId) throw new Error('Shell session is unavailable for this task.');
    return session;
  }
  private async read(id: string, session: Session, options: WaitOptions): Promise<ShellSessionResult> {
    const milliseconds = yieldTime(options.yieldTimeMs ?? shellSessionPolicy.pollYieldMs);
    const cancel = () => session.abort.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    const timer = new AbortController();
    try { await Promise.race([session.done, delay(milliseconds, undefined, { signal: timer.signal }).catch(() => {})]); }
    finally { timer.abort(); options.signal?.removeEventListener('abort', cancel); }
    const result = session.terminal ?? session.process.snapshot();
    const stdout = result.stdout.slice(session.stdout, session.stdout + shellSessionPolicy.outputCharacters);
    const stderr = result.stderr.slice(session.stderr, session.stderr + Math.max(0, shellSessionPolicy.outputCharacters - stdout.length));
    session.stdout += stdout.length; session.stderr += stderr.length;
    return { ...result, stdout, stderr, released: session.terminal ? result.released : false,
      session: { id, state: session.terminal ? result.outcome : 'running' }, hasMoreOutput: session.stdout < result.stdout.length || session.stderr < result.stderr.length };
  }
}
