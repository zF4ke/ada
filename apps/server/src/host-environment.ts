import { stat } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import type { ToolSchema } from './models/request.ts';
import { buildIdentity } from './build-identity.ts';
import { sourceCheckout } from './self-change/source-checkout.ts';

export const hostEnvironmentTool: ToolSchema = { type: 'function', function: {
  name: 'inspect_host_environment',
  description: 'Find this Ada server host, its source checkout, installation, retained state, skill and external-history locations, and conventional user folders. Returns path metadata only, never credentials or file contents. Missing paths are not proof that the information does not exist elsewhere. Use these starting points before a focused file or shell investigation.',
  parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
} };

type Host = { home: string; cwd: string; codexHome?: string; environment: NodeJS.ProcessEnv };
type LocatedPath = { path: string; purpose: string; status: 'present' | 'missing' | 'inaccessible'; kind?: 'file' | 'directory' | 'other' };
async function locate(path: string, purpose: string): Promise<LocatedPath> {
  try {
    const value = await stat(path);
    return { path, purpose, status: 'present', kind: value.isDirectory() ? 'directory' : value.isFile() ? 'file' : 'other' };
  } catch (error) {
    return { path, purpose, status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'inaccessible' };
  }
}

/** Fixed starting locations cost metadata reads, without scanning the profile or reading state contents. */
export async function inspectHostEnvironment(dataDirectory: string | undefined, host: Host = {
  home: homedir(), cwd: process.cwd(), codexHome: process.env.CODEX_HOME, environment: process.env,
}) {
  if (!dataDirectory) return { unavailable: true, reason: 'This caller does not have the Ada server data location.' };
  const data = resolve(dataDirectory), home = resolve(host.home), codex = host.codexHome ? resolve(host.codexHome) : join(home, '.codex');
  let checkout: string | null = null, checkoutError: string | undefined;
  try { checkout = await sourceCheckout(data, host.environment, host.cwd); }
  catch { checkoutError = 'The source checkout configuration could not be read. Inspect its configuration before assuming no checkout exists.'; }
  const entries: [string, string][] = [
    [data, 'Ada server retained data'],
    [join(data, 'app'), 'Installed desktop and bundled server'],
    [join(data, 'app', 'resources', 'app', 'desktop.json'), 'Installed desktop build identity'],
    [join(data, 'app', 'resources', 'server', 'runtime.json'), 'Bundled server build identity'],
    [join(data, 'ada.sqlite'), 'Retained tasks, source evidence, model attempts and operation journals. Prefer Ada read tools over raw SQL.'],
    [join(data, 'server-startup.json'), 'Latest server startup status'],
    [join(data, 'source-checkout.json'), 'Source checkout pointer'],
    [join(data, 'runtime-releases'), 'Evaluated runtime releases and active selection'],
    [join(data, 'workspaces'), 'Per-task working directories and deliverables'],
    [join(data, 'desktop'), 'Desktop preferences and retained drafts'],
    [join(data, 'skills.json'), 'Configured skill root paths'],
    [join(data, 'skills'), 'Ada-owned skills and workflow adapters'],
    [join(data, 'tools'), 'Ada-managed executables and artifact dependencies'],
    [join(home, '.agents', 'skills'), 'Global agent skills'],
    [join(codex, 'skills'), 'Codex skills'],
    [join(codex, 'plugins', 'cache'), 'Versioned Codex plugin packages. Use list_skills for compatibility and exact reads.'],
    [join(codex, 'state_5.sqlite'), 'Saved Codex thread metadata. Use external thread tools.'],
    [join(codex, 'thread_history_1.sqlite'), 'Saved Codex message history. Use external thread tools.'],
    [join(home, '.t3', 'userdata', 'state.sqlite'), 'Saved T3 Code threads. Use external thread tools.'],
    ...['Projects', 'Documents', 'Desktop', 'Downloads'].map(name => [join(home, name), `Conventional ${name} folder. May be redirected elsewhere.`] as [string, string]),
    ...(checkout ? [[checkout, 'Verified Ada source checkout'] as [string, string]] : []),
  ];
  return {
    executionHost: { name: hostname(), platform: process.platform, architecture: process.arch, userHome: home, workingDirectory: host.cwd, toolsRunOn: 'server-host' },
    runningServerBuild: buildIdentity, sourceCheckout: checkout, ...(checkoutError ? { sourceCheckoutError: checkoutError } : {}),
    locations: await Promise.all(entries.map(([path, purpose]) => locate(path, purpose))),
    discovery: {
      files: 'Use known roots with rg --files, rg, Get-ChildItem or Get-Content through task shell tools. These locations are starting points, not an exhaustive inventory.',
      evidence: 'Use inspect_conversation_failure, inspect_task_progress and read_task_history for retained results; use external thread tools for saved T3 Code or Codex messages.',
      skills: 'Use list_skills for metadata, then read_skill for the exact instructions and relevant references. A skill does not supply an unavailable runtime.',
      scope: 'Paths describe the server host. A paired desktop may be another PC. Read-only discovery does not grant new authority or start local models.',
    },
  };
}
