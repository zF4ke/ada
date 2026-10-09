import { spawn } from 'node:child_process';
import { join, isAbsolute, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { existsSync } from 'node:fs';
import { delimiter } from 'node:path';

export type ProcessRequest = { attempt: string; executable: string; arguments: string[]; cwd: string; input?: Buffer; environment?: Record<string, string> };
export type ProcessOutcome = {
  outcome: 'exited' | 'cancelled' | 'uncertain' | 'failed'; started: boolean; released: boolean;
  exitCode: number | null; stdout: string; stderr: string; outputBytes: number; truncated: boolean; error?: string;
};
type JobEvent = { kind: string; channel?: string; data?: string; exitCode?: number; cancelled?: boolean; released?: boolean; activeProcesses?: number; message?: string };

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
  return environment;
}

/** Owns only the launched process tree. A successful exit is not a verified task outcome. */
export class WindowsProcess {
  constructor(private readonly helper = join(__dirname, 'AdaJob.exe'), private readonly outputLimit = 4_000_000) {}
  async run(request: ProcessRequest, signal: AbortSignal, authorizeResume: () => Promise<boolean>, onOutput?: (channel: 'stdout' | 'stderr', text: string) => void): Promise<ProcessOutcome> {
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.attempt) || !isAbsolute(request.executable) || !isAbsolute(request.cwd) ||
      !request.arguments.every(value => typeof value === 'string' && !value.includes('\0'))) throw new Error('Invalid process request.');
    const result: ProcessOutcome = { outcome: 'uncertain', started: false, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
    if (signal.aborted) return { ...result, outcome: 'cancelled', released: true };
    const child = spawn(this.helper, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: processEnvironment() });
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    let buffer = '', retained = 0, prepared = false, terminal = false, invalid = false, cancelled = false;
    const cancel = () => { cancelled = true; if (!child.stdin.destroyed && child.stdin.writable) child.stdin.end('cancel\n'); };
    const fail = (message: string) => { invalid = true; result.error = message; cancel(); };
    child.stdin.on('error', () => { /* Exit without a terminal proof remains uncertain. */ });
    child.stderr.on('data', () => { /* Child command stderr arrives only through typed helper frames. */ });
    signal.addEventListener('abort', cancel, { once: true });
    // Serialize the full launch request as data. No shell parses helper arguments.
    child.stdin.write(JSON.stringify({ ...request, input: request.input?.toString('base64') ?? '',
      job: `Local\\Ada.Work.${request.attempt}`, environment: request.environment ?? processEnvironment() }) + '\n');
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
          prepared = true;
          void authorizeResume().then(allowed => {
            if (!allowed || signal.aborted || cancelled || terminal) cancel();
            else if (!child.stdin.destroyed) child.stdin.write('resume\n');
          }, () => cancel());
        } else if (event.kind === 'started' && prepared && !result.started) result.started = true;
        else if (event.kind === 'output' && (event.channel === 'stdout' || event.channel === 'stderr') && typeof event.data === 'string') {
          const bytes = Buffer.from(event.data, 'base64'); result.outputBytes += bytes.length;
          const keep = bytes.subarray(0, Math.max(0, this.outputLimit - retained)); retained += keep.length;
          result.truncated ||= keep.length < bytes.length;
          const decoded = decoders[event.channel].write(keep);
          result[event.channel] += decoded;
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
    return new Promise(resolve => {
      child.once('error', error => { result.error = error.message; result.outcome = 'failed'; result.released = true; });
      child.once('close', () => {
        signal.removeEventListener('abort', cancel);
        result.stdout += decoders.stdout.end(); result.stderr += decoders.stderr.end();
        if (invalid || !terminal && result.outcome !== 'failed') { result.outcome = 'uncertain'; result.released = false; result.error ??= 'Process helper exited without confirmed cleanup.'; }
        resolve(result);
      });
    });
  }
}
