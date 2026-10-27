import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { existsSync } from 'node:fs';
import { delimiter } from 'node:path';

export type ProcessRequest = { attempt: string; executable: string; arguments: string[]; cwd: string; input?: Buffer; environment?: Record<string, string>; duplex?: boolean; outputRetention?: 'bounded' | 'none'; desktop?: 'isolated' };
export type ProcessOutcome = {
  outcome: 'exited' | 'cancelled' | 'uncertain' | 'failed'; started: boolean; released: boolean;
  exitCode: number | null; stdout: string; stderr: string; outputBytes: number; truncated: boolean; error?: string;
  desktop?: { mode: 'isolated'; name: string };
};
type JobEvent = { kind: string; channel?: string; data?: string; exitCode?: number; cancelled?: boolean; released?: boolean; activeProcesses?: number; message?: string; desktop?: string };
export type OwnedProcess = { ready: Promise<void>; done: Promise<ProcessOutcome>; snapshot(): ProcessOutcome; write(input: string): void; cancel(): void };

function streamEnvironment(environment: Record<string, string>): Record<string, string> {
  return Object.keys(environment).some(key => key.toLowerCase() === 'pythonioencoding') ? environment : { ...environment, PYTHONIOENCODING: 'utf-8' };
}

export function processEnvironment(directory?: string, runtimeDirectory = __dirname): Record<string, string> {
  const allowed = new Set(['systemroot', 'windir', 'systemdrive', 'comspec', 'path', 'pathext', 'temp', 'tmp', 'userprofile', 'appdata', 'localappdata', 'programfiles', 'programfiles(x86)', 'programdata']);
  const environment = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => allowed.has(entry[0].toLowerCase()) && typeof entry[1] === 'string'));
  const searchTools = join(runtimeDirectory, 'tools', 'ripgrep');
  if (existsSync(join(searchTools, 'rg.exe'))) {
    const key = Object.keys(environment).find(key => key.toLowerCase() === 'path') ?? 'PATH';
    environment[key] = [searchTools, environment[key] ?? ''].join(delimiter);
  }
  if (directory) {
    environment.ADA_DATA_DIR = resolve(directory);
    const tools = join(directory, 'development', 'toolchain');
    if (existsSync(join(tools, 'node.exe')) && existsSync(join(tools, 'git', 'cmd', 'git.exe'))) {
      const key = Object.keys(environment).find(key => key.toLowerCase() === 'path') ?? 'PATH';
      environment[key] = [tools, join(tools, 'git', 'cmd'), environment[key] ?? ''].join(delimiter);
    }
  }
  return streamEnvironment(environment);
}

/** Owns only the launched process tree. A successful exit is not a verified task outcome. */
export class WindowsProcess {
  constructor(private readonly helper = join(__dirname, 'AdaJob.exe'), private readonly outputLimit = 4_000_000) {}
  get runtimeDirectory() { return dirname(this.helper); }
  withOutputLimit(bytes: number) { return new WindowsProcess(this.helper, bytes); }
  async probeReleased(attempt: string): Promise<boolean> {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(attempt)) return false;
    try {
      const result = await promisify(execFile)(this.helper, ['--probe', attempt], { windowsHide: true, env: processEnvironment(), timeout: 10_000, maxBuffer: 4_096 });
      const proof = JSON.parse(result.stdout);
      return proof.released === true;
    } catch { return false; }
  }
  async run(request: ProcessRequest, signal: AbortSignal, authorizeResume: () => Promise<boolean>, onOutput?: (channel: 'stdout' | 'stderr', text: string) => void): Promise<ProcessOutcome> {
    return this.start(request, signal, authorizeResume, onOutput).done;
  }
  start(request: ProcessRequest, signal: AbortSignal, authorizeResume: () => Promise<boolean>, onOutput?: (channel: 'stdout' | 'stderr', text: string) => void): OwnedProcess {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.attempt) || !isAbsolute(request.executable) || !isAbsolute(request.cwd) ||
      !request.arguments.every(value => typeof value === 'string' && !value.includes('\0')) || request.desktop !== undefined && request.desktop !== 'isolated') throw new Error('Invalid process request.');
    const result: ProcessOutcome = { outcome: 'uncertain', started: false, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
    if (signal.aborted) {
      result.outcome = 'cancelled'; result.released = true;
      return { ready: Promise.resolve(), done: Promise.resolve(result), snapshot: () => ({ ...result }), write: () => { throw new Error('Process is not running.'); }, cancel() {} };
    }
    const child = spawn(this.helper, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: processEnvironment() });
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    let buffer = '', retained = 0, prepared = false, terminal = false, invalid = false, cancelled = false;
    let ready!: () => void;
    const preparedProcess = new Promise<void>(resolve => { ready = resolve; });
    const cancel = () => { cancelled = true; if (!child.stdin.destroyed && child.stdin.writable) child.stdin.end('cancel\n'); };
    const fail = (message: string) => { invalid = true; result.error = message; cancel(); };
    child.stdin.on('error', () => { /* Exit without a terminal proof remains uncertain. */ });
    child.stderr.on('data', () => { /* Child command stderr arrives only through typed helper frames. */ });
    signal.addEventListener('abort', cancel, { once: true });
    // Serialize the full launch request as data. No shell parses helper arguments.
    child.stdin.write(JSON.stringify({ ...request, input: request.input?.toString('base64') ?? '',
      job: `Local\\Ada.Work.${request.attempt}`, environment: streamEnvironment(request.environment ?? processEnvironment()) }) + '\n');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1_000_000) { fail('Invalid process-helper frame.'); buffer = ''; return; }
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        let event: JobEvent;
        try { event = JSON.parse(line) as JobEvent; } catch { fail('Invalid process-helper response.'); continue; }
        if (invalid || terminal) { fail('Unexpected process-helper response.'); continue; }
        if (event.kind === 'prepared') {
          if (prepared) { fail('Duplicate process preparation.'); continue; }
          if (request.desktop === 'isolated') {
            if (typeof event.desktop !== 'string' || !/^AdaCheck_[a-f0-9]{32}$/.test(event.desktop)) { fail('The process helper did not establish an isolated desktop.'); continue; }
            result.desktop = { mode: 'isolated', name: event.desktop };
          }
          prepared = true;
          void authorizeResume().then(allowed => {
            if (!allowed || signal.aborted || cancelled || terminal) cancel();
            else if (!child.stdin.destroyed) child.stdin.write('resume\n');
          }, () => cancel());
        } else if (event.kind === 'started' && prepared && !result.started) { result.started = true; ready(); }
        else if (event.kind === 'output' && (event.channel === 'stdout' || event.channel === 'stderr') && typeof event.data === 'string') {
          const bytes = Buffer.from(event.data, 'base64'); result.outputBytes += bytes.length;
          const streaming = request.outputRetention === 'none';
          const keep = streaming ? bytes : bytes.subarray(0, Math.max(0, this.outputLimit - retained));
          if (!streaming) { retained += keep.length; result.truncated ||= keep.length < bytes.length; }
          const decoded = decoders[event.channel].write(keep);
          if (!streaming) result[event.channel] += decoded;
          try { onOutput?.(event.channel, decoded); } catch { fail('Process output consumer failed.'); }
        } else if (event.kind === 'finished' && prepared && event.released === true && event.activeProcesses === 0 && Number.isSafeInteger(event.exitCode)) {
          terminal = true; result.released = true; result.exitCode = event.exitCode!;
          result.outcome = event.cancelled ? 'cancelled' : 'exited';
        } else if (event.kind === 'failure' && typeof event.released === 'boolean') {
          terminal = true; result.released = event.released; result.outcome = event.released ? 'failed' : 'uncertain'; result.error = event.message ?? 'Process setup failed.';
        } else fail('Unexpected process-helper event.');
      }
    });
    if (signal.aborted) cancel();
    const done = new Promise<ProcessOutcome>(resolve => {
      child.once('error', error => { result.error = error.message; result.outcome = 'failed'; result.released = true; });
      child.once('close', () => {
        ready();
        signal.removeEventListener('abort', cancel);
        const tails = { stdout: decoders.stdout.end(), stderr: decoders.stderr.end() };
        if (request.outputRetention === 'none') {
          for (const channel of ['stdout', 'stderr'] as const) if (tails[channel]) {
            try { onOutput?.(channel, tails[channel]); }
            catch {
              result.error = 'Process output consumer failed.';
              if (result.released) result.outcome = 'failed';
            }
          }
        }
        else { result.stdout += tails.stdout; result.stderr += tails.stderr; }
        if (invalid || !terminal && result.outcome !== 'failed') { result.outcome = 'uncertain'; result.released = false; result.error ??= 'Process helper exited without confirmed cleanup.'; }
        resolve(result);
      });
    });
    return {
      ready: preparedProcess, done, snapshot: () => ({ ...result }), cancel,
      write: input => {
        if (!request.duplex || !result.started || terminal || cancelled || child.stdin.destroyed || !child.stdin.writable) throw new Error('Process input is unavailable.');
        child.stdin.write(JSON.stringify({ kind: 'input', data: Buffer.from(input, 'utf8').toString('base64') }) + '\n');
      },
    };
  }
}
