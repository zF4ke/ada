import { spawn } from 'node:child_process';

/** Keep binary Git blobs intact across the job owner's UTF-8 diagnostic transport. */
const executable = process.argv[2], arguments_: unknown = JSON.parse(process.argv[3] ?? 'null');
if (!executable || !Array.isArray(arguments_) || arguments_.some(argument => typeof argument !== 'string' || argument.includes('\0'))) throw new Error('Invalid plugin Git arguments.');
const child = spawn(executable, arguments_ as string[], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let count = 0; const parts: Buffer[] = [];
child.stdout.on('data', (bytes: Buffer) => { count += bytes.length; if (count > 33_000_000) { child.kill(); process.exitCode = 1; } else parts.push(bytes); });
child.stderr.on('data', () => { /* URLs and Git diagnostics may contain private repository details. */ });
child.once('error', () => { process.exitCode = 1; });
child.once('close', code => { if (code !== 0 || count > 33_000_000) process.exitCode = 1; else process.stdout.write(Buffer.concat(parts).toString('base64')); });
