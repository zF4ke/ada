import { readFile, stat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { ExternalProject, ExternalProjectDefinition } from '../../../../packages/protocol/src/external-projects.ts';

const maximumRegistryBytes = 128_000, maximumProjects = 32;
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048 && !value.includes('\0');
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 32 && value.every(text);
export function parseExternalProjects(value: unknown): ExternalProjectDefinition[] {
  const config = value as { version?: unknown; projects?: unknown } | null;
  if (!config || config.version !== 1 || !Array.isArray(config.projects) || config.projects.length > maximumProjects) throw new Error('Invalid external project registry.');
  const ids = new Set<string>();
  return config.projects.map((raw: unknown) => {
    const project = raw as ExternalProjectDefinition | null;
    if (!project || !text(project.id) || !/^[a-z][a-z0-9-]{0,63}$/.test(project.id) || ids.has(project.id) || !text(project.name) || !text(project.purpose) ||
      project.sourceRoot !== null && (!text(project.sourceRoot) || !isAbsolute(project.sourceRoot)) || !strings(project.capabilities) || !strings(project.documentation)) throw new Error('Invalid external project definition.');
    const launcher = project.launcher;
    if (launcher !== null && (!launcher || !text(launcher.executable) || !isAbsolute(launcher.executable) || !/\.exe$/i.test(launcher.executable) || !strings(launcher.arguments) || !text(launcher.cwd) || !isAbsolute(launcher.cwd))) throw new Error('External launchers require an executable, structured arguments and a working directory.');
    if (project.documentation.some(path => isAbsolute(path) || path.split(/[\\/]/).includes('..'))) throw new Error('Project documentation must stay inside its source root.');
    ids.add(project.id);
    return { id: project.id, name: project.name, purpose: project.purpose, sourceRoot: project.sourceRoot, launcher: launcher && { ...launcher, arguments: [...launcher.arguments] }, capabilities: [...project.capabilities], documentation: [...project.documentation] };
  });
}
async function exists(path: string | null, directory: boolean) {
  if (!path) return false;
  try { const info = await stat(path); return directory ? info.isDirectory() : info.isFile(); } catch { return false; }
}
export class ExternalProjectCatalog {
  constructor(private readonly directory: string, private readonly host = hostname()) {}
  async list(): Promise<ExternalProject[]> {
    let bytes: Buffer;
    try { bytes = await readFile(join(this.directory, 'external-projects.json')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    if (bytes.length > maximumRegistryBytes) throw new Error('External project registry exceeds its size limit.');
    const projects = parseExternalProjects(JSON.parse(bytes.toString('utf8')));
    return Promise.all(projects.map(async project => ({ ...project, kind: 'external-project' as const, host: this.host,
      sourceStatus: await exists(project.sourceRoot, true) ? 'available' as const : 'missing' as const,
      launchStatus: project.launcher && await exists(project.launcher.executable, false) && await exists(project.launcher.cwd, true) ? 'available' as const : 'missing' as const })));
  }
  async project(id: string) {
    const project = (await this.list()).find(project => project.id === id);
    if (!project) throw new Error('This project is not registered on this PC.');
    return project;
  }
}
export async function inspectExternalProjects(directory: string) {
  const projects = await new ExternalProjectCatalog(directory).list();
  return { host: hostname(), scope: 'server-host', projects, qualification: 'Independent installed programs. Source folders are separate from launchers. Listing does not launch apps or activate audio.' };
}
