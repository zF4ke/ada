import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { processEnvironment, WindowsProcess } from './process.ts';

/** Interactive stdio under the same Windows job ownership as task processes. */
export class OwnedStdio extends EventEmitter {
  readonly attemptId = randomUUID();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin: Writable;
  private readonly child;
  private buffer = '';
  private prepared = false;
  private started = false;
  private terminal = false;
  constructor(launch: { executable: string; arguments: string[]; cwd: string; env?: NodeJS.ProcessEnv }, private readonly helper = join(__dirname, 'AdaJob.exe')) {
    super();
    if (!isAbsolute(launch.executable) || !isAbsolute(launch.cwd)) throw new Error('Owned processes require absolute paths.');
    this.child = spawn(helper, [], { windowsHide: true, stdio: 'pipe', env: processEnvironment() });
    this.stdin = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        this.child.stdin.write(JSON.stringify({ kind: 'input', data: chunk.toString('base64') }) + '\n', callback);
      },
      final: callback => { this.child.stdin.end(callback); },
    });
    const attempt = this.attemptId;
    this.child.stdin.write(JSON.stringify({ attempt, job: `Local\\Ada.Work.${attempt}`, executable: launch.executable, arguments: launch.arguments,
      cwd: launch.cwd, environment: Object.fromEntries(Object.entries(launch.env ?? processEnvironment()).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), duplex: true }) + '\nresume\n');
    this.child.stdout.setEncoding('utf8'); this.child.stderr.resume();
    this.child.stdin.on('error', error => { if (!this.stdin.destroyed) this.stdin.destroy(error); });
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      if (this.buffer.length > 1_000_000) { this.kill(); return; }
      let newline;
      while ((newline = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
        try {
          const event = JSON.parse(line) as { kind: string; channel?: string; data?: string; released?: boolean; activeProcesses?: number };
          if (event.kind === 'prepared' && !this.prepared) this.prepared = true;
          else if (event.kind === 'started' && this.prepared && !this.started) this.started = true;
          else if (event.kind === 'output' && this.prepared && typeof event.data === 'string' && (event.channel === 'stdout' || event.channel === 'stderr')) this[event.channel].write(Buffer.from(event.data, 'base64'));
          else if (event.kind === 'finished' && event.released === true && event.activeProcesses === 0) this.terminal = true;
          else throw new Error('Invalid owned process state.');
        } catch { this.kill(); }
      }
    });
    this.child.on('error', () => this.emit('error', new Error('Owned process could not start.')));
    this.child.on('close', () => { this.stdout.end(); this.stderr.end(); this.emit('close'); });
  }
  kill() { return this.child.kill(); }
  released() { return this.terminal; }
  async confirmReleased() { return this.terminal || await new WindowsProcess(this.helper).probeReleased(this.attemptId); }
}
