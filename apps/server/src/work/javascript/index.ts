import { isAbsolute, join } from 'node:path';
import { lstat } from 'node:fs/promises';
import type { Resource } from '../../../../../packages/protocol/src/work.ts';
import type { ToolExecution } from '../tools.ts';
import type { WorkspaceFiles } from '../files.ts';
import { processEnvironment, WindowsProcess } from '../process.ts';
import { JavaScriptSession, type JavaScriptHost } from './session.ts';
import { javascriptPolicy as policy, type JavaScriptResult } from './protocol.ts';
export { javascriptPolicy } from './protocol.ts';
export type { JavaScriptResult, JavaScriptItem, JavaScriptError } from './protocol.ts';
export { javascriptTools, javascriptToolNames } from './schema.ts';
export { liveJavaScriptEffect, liveJavaScriptEffectSql } from './effect.ts';

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
type Options = Partial<JavaScriptHost>;
function yieldTime(value: unknown, fallback = policy.defaultYieldMs) {
  const number = value ?? fallback;
  if (!Number.isSafeInteger(number) || Number(number) < 0 || Number(number) > policy.maximumYieldMs) throw new Error('Choose a JavaScript yield time between 0 and 30000 ms.');
  return Number(number);
}
function validate(name: string, args: Record<string, unknown>) {
  if (name === 'javascript') {
    if (typeof args.code !== 'string' || !args.code.trim() || args.code.length > policy.codeCharacters) throw new Error('Supply a nonempty JavaScript cell of at most 128000 characters.');
    if (args.session_id !== undefined && !uuid(args.session_id)) throw new Error('Use the exact JavaScript session_id.');
    const timeout = args.timeout_ms ?? policy.defaultTimeoutMs;
    if (!Number.isSafeInteger(timeout) || Number(timeout) < 1 || Number(timeout) > policy.maximumTimeoutMs) throw new Error('Choose a JavaScript timeout between 1 and 120000 ms.');
  } else if (name === 'javascript_poll' || name === 'javascript_reset') {
    if (!uuid(args.session_id) || name === 'javascript_poll' && !uuid(args.cell_id)) throw new Error('Use the exact JavaScript session_id and cell_id returned by the evaluation.');
    if (args.cancel !== undefined && typeof args.cancel !== 'boolean') throw new Error('Choose whether to cancel the JavaScript worker.');
  } else throw new Error('Unknown JavaScript tool.');
  yieldTime(args.yield_time_ms);
}

/** Session lifetime belongs to the task, while admission leases cover one active evaluation. */
export class JavaScriptSessions {
  private readonly sessions = new Map<string, JavaScriptSession>();
  private readonly current = new Map<string, string>();
  private readonly host: JavaScriptHost;
  private closed = false;
  constructor(options: Options = {}) {
    this.host = { processes: options.processes ?? new WindowsProcess(undefined, policy.sessionProtocolBytes + 1_000_000),
      workerPath: options.workerPath ?? join(__dirname, 'javascript-worker.cjs'), nodeBinary: options.nodeBinary ?? process.execPath,
      environment: options.environment ?? processEnvironment() };
  }
  taskIds() { return [...new Set([...this.sessions.values()].filter(session => session.owned).map(session => session.taskId))]; }
  hasPending(taskId: string) { return [...this.sessions.values()].some(session => session.taskId === taskId && session.busy); }
  assertOwned(taskId: string, sessionId: string, cellId?: string) {
    const session = this.get(taskId, sessionId);
    if (cellId !== undefined && !session.cells.has(cellId)) throw new Error('This JavaScript cell does not belong to the selected session.');
  }
  async prepare(taskId: string, name: string, args: Record<string, unknown>, workspace: WorkspaceFiles): Promise<Resource[]> {
    validate(name, args);
    if (name !== 'javascript') { this.assertOwned(taskId, args.session_id as string, name === 'javascript_poll' ? args.cell_id as string : undefined); return []; }
    const session = this.selected(taskId, args.session_id as string | undefined);
    if (session?.busy) throw new Error('This task already has a running JavaScript cell. Use javascript_poll before evaluating another cell.');
    return [{ key: 'local', mode: 'write' }, await workspace.resource('', 'write'), { key: `javascript/${taskId}`, mode: 'write' }];
  }
  async execute(taskId: string, attemptId: string, name: string, args: Record<string, unknown>, workspace: string,
    signal: AbortSignal, authorize: () => Promise<boolean>): Promise<JavaScriptResult> {
    validate(name, args);
    if (this.closed) throw new Error('JavaScript execution is closed.');
    if (signal.aborted) { await this.cancelTask(taskId); signal.throwIfAborted(); }
    if (name !== 'javascript') {
      const session = this.get(taskId, args.session_id as string);
      this.assertOwned(taskId, args.session_id as string, name === 'javascript_poll' ? args.cell_id as string : undefined);
      if (!await authorize() || signal.aborted) return session.stop('JavaScript control was stopped before dispatch. Variables were discarded.');
      if (name === 'javascript_reset' || args.cancel === true) return session.stop('The JavaScript session was explicitly reset. Variables were discarded.');
      return session.read(args.cell_id as string, yieldTime(args.yield_time_ms), signal, false, true);
    }
    let session = this.selected(taskId, args.session_id as string | undefined);
    if (session?.busy) throw new Error('Poll the running JavaScript cell before evaluating more code.');
    if (!session) {
      if (!isAbsolute(workspace) || (await lstat(workspace)).isSymbolicLink()) throw new Error('Use the absolute task workspace without a filesystem link.');
      if (this.taskIds().length >= policy.maximumSessions) throw new Error('The JavaScript worker limit is reached. Close an owned session before starting another.');
      session = new JavaScriptSession(taskId, attemptId, workspace, this.host, authorize);
      this.sessions.set(session.id, session); this.current.set(taskId, session.id);
      const cancel = () => { void session!.stop('JavaScript startup was cancelled. Variables were discarded.'); };
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      try { await session.ready(signal); }
      finally { signal.removeEventListener('abort', cancel); }
    }
    // Each evaluation has fresh admission even when the Node process already exists.
    if (!await authorize() || signal.aborted) return session.stop('JavaScript evaluation was stopped before dispatch. Variables were discarded.');
    session.evaluate(attemptId, args.code as string, Number(args.timeout_ms ?? policy.defaultTimeoutMs));
    return session.read(attemptId, yieldTime(args.yield_time_ms), signal);
  }
  async terminal(taskId: string, cellId: string) {
    const session = [...this.sessions.values()].find(session => session.taskId === taskId && session.cells.has(cellId));
    if (!session) throw new Error('This JavaScript cell is no longer available. Use its retained task history.');
    return session.terminal(cellId);
  }
  async cancelTask(taskId: string) {
    const results = await Promise.all([...this.sessions.values()].filter(session => session.taskId === taskId && session.owned)
      .map(session => session.stop('The task stopped or finished. Its JavaScript variables and owned processes were discarded.')));
    if (results.some(result => !result.released)) throw new Error('JavaScript process cleanup is unconfirmed. Its ownership has been retained for recovery.');
  }
  async cancelAll() { await Promise.all(this.taskIds().map(taskId => this.cancelTask(taskId))); }
  async retain(taskIds: Set<string>) {
    for (const taskId of [...new Set([...this.sessions.values()].map(session => session.taskId))]) if (!taskIds.has(taskId)) {
      await this.cancelTask(taskId);
      for (const [id, session] of this.sessions) if (session.taskId === taskId) this.sessions.delete(id);
      this.current.delete(taskId);
    }
  }
  async close() { this.closed = true; await this.cancelAll(); this.sessions.clear(); this.current.clear(); }
  async recover(attemptId: string, sessionId: string): Promise<ToolExecution | undefined> {
    if (!uuid(attemptId) || !uuid(sessionId) || !await this.host.processes.probeReleased(sessionId)) return;
    return { outcome: 'failed', released: true, value: { session: { id: sessionId, state: 'closed', variablesRetained: false },
      cell: { id: attemptId, state: 'failed' }, resetReason: 'The server restarted and this JavaScript worker is confirmed released. Variables were discarded. Completion and external effects are unknown. Read retained results before retrying; code was not replayed.', goalVerified: false } };
  }
  private get(taskId: string, sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session || session.taskId !== taskId) throw new Error('This JavaScript session is unavailable for this task. Server restart discards variables; no state was replayed.');
    return session;
  }
  private selected(taskId: string, sessionId?: string) {
    if (sessionId) {
      const session = this.get(taskId, sessionId);
      if (!session.running) throw new Error('This JavaScript session is closed and its variables were discarded. Omit session_id to create a fresh session.');
      return session;
    }
    const id = this.current.get(taskId), session = id ? this.sessions.get(id) : undefined;
    return session?.running ? session : undefined;
  }
}

export function javaScriptExecution(result: JavaScriptResult, control = false): ToolExecution {
  return { outcome: !result.released && result.session.state === 'closed' ? 'uncertain'
    : result.cell?.state === 'failed' ? 'failed' : result.cell?.state === 'cancelled' ? 'cancelled' : 'succeeded',
  released: control ? result.session.state === 'running' || result.released : result.released, value: result };
}
