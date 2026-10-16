import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import type { ToolSchema } from '../models/request.ts';
import { processEnvironment } from './process.ts';

export const launchApplicationTool: ToolSchema = { type: 'function', function: { name: 'launch_application',
  description: 'Open an owner-requested Windows desktop application with structured arguments, for example VLC with the verified song path. Its window and playback can stay open after this task. Returns when Windows starts the process; use screen observations or app-specific state to verify readiness and the requested outcome. Do not use for shell interpreters, background services, build commands or local model inference. Call alone.',
  parameters: { type: 'object', additionalProperties: false, properties: { executable: { type: 'string', minLength: 1 }, arguments: { type: 'array', maxItems: 64, items: { type: 'string' } }, cwd: { type: 'string', minLength: 1 } }, required: ['executable', 'arguments'] } } };
type Launch = { executable: string; arguments: string[]; cwd: string };
export function applicationRequest(args: Record<string, unknown>): Launch {
  const executable = args.executable, arguments_ = args.arguments, cwd = args.cwd ?? (typeof executable === 'string' ? dirname(executable) : undefined);
  if (typeof executable !== 'string' || !isAbsolute(executable) || !/\.exe$/i.test(executable) || executable.includes('\0') ||
      typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0') || !Array.isArray(arguments_) || arguments_.length > 64 || arguments_.some(value => typeof value !== 'string' || value.includes('\0')) ||
      arguments_.join('').length + executable.length > 30_000) throw new Error('Choose an absolute application executable, structured arguments and working directory.');
  if (/^(?:cmd|powershell|pwsh|wscript|cscript|mshta|rundll32|regsvr32|node|python(?:w|\d+(?:\.\d+)?)?|lms|ollama|llama-server)\.exe$/i.test(basename(executable))) throw new Error('Use an owned command or toolkit process for interpreters, services and local inference.');
  return { executable, arguments: [...arguments_] as string[], cwd };
}
type Launcher = (request: Launch) => Promise<number | undefined>;
export const startDesktopApplication: Launcher = request => new Promise((accept, reject) => {
  const child = spawn(request.executable, request.arguments, { cwd: request.cwd, env: processEnvironment(), shell: false, detached: true, windowsHide: false, stdio: 'ignore' });
  child.once('error', reject); child.once('spawn', () => { child.unref(); accept(child.pid); });
});
export async function launchApplication(args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>, launch = startDesktopApplication) {
  const request = applicationRequest(args);
  if (!(await stat(request.executable)).isFile() || !(await stat(request.cwd)).isDirectory()) throw new Error('The desktop application or its working directory is unavailable.');
  signal.throwIfAborted(); if (!await authorize()) throw new Error('Stopped before opening the application.'); signal.throwIfAborted();
  const pid = await launch(request);
  return { status: 'launched' as const, executable: request.executable, ...(pid ? { pid } : {}), lifetime: 'independent-desktop-application', goalVerified: false };
}
