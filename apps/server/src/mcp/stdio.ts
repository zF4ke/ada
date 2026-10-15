import { stat } from 'node:fs/promises';
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path';
import { deserializeMessage, type JSONRPCMessage, type Transport } from '@modelcontextprotocol/client';
import { WindowsProcess, processEnvironment, type OwnedProcess } from '../work/process.ts';
import { mcpPolicy } from './types.ts';

export async function resolveMcpExecutable(command: string, environment = process.env) {
  const paths = isAbsolute(command) ? [command] : (environment.PATH ?? environment.Path ?? '').split(delimiter)
    .flatMap(directory => extname(command) ? [join(directory, command)] : (environment.PATHEXT ?? '.EXE;.COM').split(';').map(extension => join(directory, command + extension)));
  for (const candidate of paths) if (/\.(exe|com)$/i.test(candidate) && await stat(candidate).then(value => value.isFile(), () => false)) return candidate;
  throw new Error('MCP executable was not found. Configure an installed executable and structured arguments; command scripts need an explicit interpreter.');
}
export async function resolveMcpCommand(command: string, environment: NodeJS.ProcessEnv = process.env) {
  try { return { executable: await resolveMcpExecutable(command, environment), arguments: [] as string[] }; }
  catch (error) {
    const name = command.split(/[\\/]/).at(-1)?.replace(/\.cmd$/i, '').toLowerCase();
    if (name !== 'npx' && name !== 'npm') throw error;
    const shims = isAbsolute(command) ? [command.endsWith('.cmd') ? command : command + '.cmd']
      : (environment.PATH ?? environment.Path ?? '').split(delimiter).map(path => join(path, name + '.cmd'));
    for (const shim of shims) {
      const script = join(dirname(shim), 'node_modules', 'npm', 'bin', name + '-cli.js');
      if (!await stat(shim).then(value => value.isFile(), () => false) || !await stat(script).then(value => value.isFile(), () => false)) continue;
      const sibling = join(dirname(shim), 'node.exe');
      const executable = await stat(sibling).then(value => value.isFile(), () => false) ? sibling : process.execPath;
      return { executable, arguments: [script] };
    }
    throw new Error('The npm launcher is unavailable. Install npm or configure a Node executable and MCP server script explicitly.');
  }
}
/** Adapts SDK JSON-RPC to Ada's already-owned duplex process tree. */
export class OwnedMcpTransport implements Transport {
  onclose?: () => void; onerror?: (error: Error) => void; onmessage?: (message: JSONRPCMessage) => void;
  private process?: OwnedProcess; private buffer = ''; private bufferedBytes = 0; private stderr = ''; released = true;
  constructor(private readonly directory: string, private readonly command: { executable: string; args: string[]; cwd: string; env: Record<string, string> }, private readonly signal: AbortSignal,
    private readonly authorize: () => Promise<boolean>, private readonly processId: string, private readonly processes = new WindowsProcess(undefined, mcpPolicy.maximumMessageBytes)) {}
  async start() {
    this.process = this.processes.start({ attempt: this.processId, executable: this.command.executable, arguments: this.command.args, cwd: this.command.cwd,
      environment: { ...processEnvironment(this.directory), ...this.command.env }, duplex: true, outputRetention: 'none' }, this.signal, this.authorize, (channel, chunk) => {
      if (channel === 'stderr') { this.stderr = (this.stderr + chunk).slice(-mcpPolicy.diagnosticCharacters); return; }
      this.buffer += chunk; this.bufferedBytes += Buffer.byteLength(chunk);
      if (this.bufferedBytes > mcpPolicy.maximumMessageBytes) { this.process?.cancel(); this.onerror?.(new Error('MCP response exceeds the message size limit.')); return; }
      let newline: number;
      while ((newline = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1); this.bufferedBytes -= Buffer.byteLength(line) + 1;
        if (!line.trim()) continue;
        try { this.onmessage?.(deserializeMessage(line)); }
        catch { this.process?.cancel(); this.onerror?.(new Error('MCP server returned invalid JSON-RPC on stdout. Diagnostic logs belong on stderr.')); return; }
      }
    });
    this.released = false;
    void this.process.done.then(result => { this.released = result.released; if (result.error) this.onerror?.(new Error(result.error)); this.onclose?.(); });
    await this.process.ready;
    if (!this.process.snapshot().started) throw new Error(this.process.snapshot().error ?? 'MCP process did not start.');
  }
  async send(message: JSONRPCMessage) { if (!this.process) throw new Error('MCP process is not connected.'); this.process.write(JSON.stringify(message) + '\n'); }
  async close() { if (this.process) { this.process.cancel(); this.released = (await this.process.done).released; } }
  diagnostics() { return this.stderr; }
}
