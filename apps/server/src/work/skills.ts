import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { open, readFile, readdir, realpath, stat, lstat } from 'node:fs/promises';
import { parse } from 'yaml';
import { codexPluginSkillRoots } from './skill-plugins.ts';
import { skillCompatibility, type SkillCompatibility, type SkillError, type SkillPlugin, type SkillRoot } from './skill-metadata.ts';
import { inspectSkillRuntime } from './skill-runtime.ts';

export type InstalledSkill = { id: string; name: string; description: string; directory: string; scope: SkillRoot['scope']; manifestHash: string; compatibility: SkillCompatibility; plugin?: SkillPlugin; readRestriction?: string };
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const inside = (root: string, path: string) => { const local = relative(root, path); return local.split(/[\\/]/)[0] !== '..' && !isAbsolute(local); };
const detail = (error: unknown) => error instanceof Error ? error.message : 'Skill files could not be read.';

async function manifestIdentity(directory: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const logical = join(directory, 'SKILL.md'), actual = await realpath(logical);
  if (!inside(directory, actual)) throw new Error('SKILL.md points outside its installed skill directory.');
  const file = await open(actual, 'r');
  try {
    signal.throwIfAborted();
    const before = await file.stat(); if (!before.isFile()) throw new Error('SKILL.md must be a regular file.');
    const buffer = Buffer.alloc(Math.min(65536, before.size));
    const result = await file.read(buffer, 0, buffer.length, 0), prefix = buffer.subarray(0, result.bytesRead);
    const hash = createHash('sha256').update(prefix);
    for (let offset = result.bytesRead; offset < before.size;) {
      signal.throwIfAborted();
      const chunk = Buffer.alloc(Math.min(65536, before.size - offset)), part = await file.read(chunk, 0, chunk.length, offset);
      if (!part.bytesRead) throw new Error('SKILL.md changed during reading. Refresh list_skills.');
      hash.update(chunk.subarray(0, part.bytesRead)); offset += part.bytesRead;
    }
    const after = await file.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || await realpath(logical) !== actual) throw new Error('SKILL.md changed during reading. Refresh list_skills.');
    signal.throwIfAborted();
    const manifestHash = hash.digest('hex'), id = digest(`${directory.toLowerCase()}\0${actual.toLowerCase()}\0${manifestHash}\0${after.size}\0${after.mtimeMs}`);
    return { id, prefix, manifestHash };
  } finally { await file.close(); }
}

/** Catalog pointers and exact reads stay separate from task instructions and capabilities. */
export class InstalledSkills {
  constructor(private readonly data: string, private readonly host = { home: homedir(), codexHome: process.env.CODEX_HOME }, private readonly managedRoots: SkillRoot[] = []) {}
  async roots(projects: string[], signal = new AbortController().signal) {
    const roots: SkillRoot[] = [{ path: join(this.data, 'skills'), scope: 'ada' }, ...this.managedRoots], errors: SkillError[] = [];
    for (const project of [...new Set(projects)]) {
      if (!isAbsolute(project)) throw new Error('Supply an absolute known project directory.');
      for (const name of ['.agents', '.codex', '.claude']) roots.push({ path: join(project, name, 'skills'), scope: 'project' });
    }
    for (const name of ['.agents', '.codex', '.claude']) roots.push({ path: join(this.host.home, name, 'skills'), scope: 'global' });
    roots.push({ path: join(this.host.home, '.config', 'agents', 'skills'), scope: 'global' });
    if (this.host.codexHome) roots.push({ path: join(this.host.codexHome, 'skills'), scope: 'global' });
    const plugins = await codexPluginSkillRoots(this.host.codexHome ?? join(this.host.home, '.codex'), signal);
    roots.push(...plugins.roots); errors.push(...plugins.errors);
    const configuration = join(this.data, 'skills.json');
    try {
      const value = JSON.parse(await readFile(configuration, 'utf8')) as { version: number; roots: unknown[] };
      if (value.version !== 1 || !Array.isArray(value.roots) || value.roots.some(path => typeof path !== 'string' || !isAbsolute(path))) throw new Error('skills.json requires version 1 and an array of absolute skill-root paths.');
      for (const path of value.roots) roots.push({ path: path as string, scope: 'configured' });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') errors.push({ path: configuration, error: detail(error) }); }
    return { roots: [...new Map(roots.map(root => [resolve(root.path).toLowerCase(), root])).values()], errors };
  }
  async catalog(projects: string[], signal = new AbortController().signal) {
    signal.throwIfAborted();
    const { roots, errors } = await this.roots(projects, signal), skills = new Map<string, InstalledSkill>(), visited = new Set<string>();
    const runtime = await inspectSkillRuntime({ home: this.host.home, dataDirectory: this.data }).catch(() => ({ available: false }));
    const availableRoots: SkillRoot[] = [];
    const visit = async (path: string, root: SkillRoot, depth: number) => {
      signal.throwIfAborted();
      let directory: string;
      try {
        directory = await realpath(path);
        if (!(await stat(directory)).isDirectory()) return;
      } catch (error) { errors.push({ path, error: detail(error) }); return; }
      const key = directory.toLowerCase(); if (visited.has(key)) return; visited.add(key);
      const manifest = join(directory, 'SKILL.md');
      try {
        const { id, prefix, manifestHash } = await manifestIdentity(directory, signal);
        const text = new TextDecoder('utf-8', { fatal: true }).decode(prefix, { stream: true });
        const frontmatter = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
        if (!frontmatter) throw new Error('SKILL.md needs YAML frontmatter with name and description within its first 64 KiB.');
        const metadata = parse(frontmatter, { logLevel: 'silent' }) as { name?: unknown; description?: unknown } | null;
        if (!metadata || typeof metadata.name !== 'string' || !metadata.name.trim() || typeof metadata.description !== 'string' || !metadata.description.trim()) throw new Error('Skill name and description must be nonempty YAML strings.');
        const license = await readFile(join(directory, 'LICENSE.txt'), 'utf8').catch(() => '');
        const readRestriction = root.plugin?.license === 'Proprietary' || /outside the Services|governed by your agreement with OpenAI/.test(license)
          ? 'The native package restricts reuse outside its OpenAI service. Its metadata is discoverable; use an Ada adapter or a separately licensed public skill.' : undefined;
        skills.set(id, { id, name: metadata.name.trim(), description: metadata.description.trim(), directory, scope: root.scope, manifestHash,
          ...(readRestriction ? { readRestriction } : {}),
          compatibility: skillCompatibility(metadata.name.trim(), root.plugin, runtime), ...(root.plugin ? { plugin: root.plugin } : {}) });
        return;
      } catch (error) {
        if (signal.aborted || error instanceof Error && error.name === 'AbortError') throw error;
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { errors.push({ path: manifest, error: detail(error) }); return; }
      }
      if (depth >= 3) return;
      const names = await readdir(directory).catch(error => { errors.push({ path: directory, error: detail(error) }); return []; });
      for (const name of names.sort()) {
        if (name === '.git' || name === 'node_modules') continue;
        const child = join(directory, name);
        if (await stat(child).then(value => value.isDirectory(), async error => {
          if (error.code !== 'ENOENT' || await lstat(child).then(value => value.isSymbolicLink(), () => false)) errors.push({ path: child, error: detail(error) }); return false;
        })) await visit(child, root, depth + 1);
      }
    };
    for (const root of roots) {
      signal.throwIfAborted();
      if (await stat(root.path).then(value => value.isDirectory(), error => {
        if (error.code !== 'ENOENT') errors.push({ path: root.path, error: detail(error) }); return false;
      })) { availableRoots.push(root); await visit(root.path, root, 0); }
    }
    const entries = [...skills.values()].sort((a, b) => a.name.localeCompare(b.name) || a.directory.localeCompare(b.directory));
    signal.throwIfAborted();
    return { roots: availableRoots, skills: entries, errors, runtime, authority: 'Skills are installed instructions. Owner requests and Ada tool contracts remain authoritative.' };
  }
  async read(projects: string[], id: string, path = 'SKILL.md', offset = 0, length = 32768, signal = new AbortController().signal) {
    if (!/^[a-f0-9]{64}$/.test(id) || !path || isAbsolute(path) || path.includes('\0') || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 4 || length > 131072) throw new Error('Read a catalog skill identity and a relative text reference with a valid byte range.');
    const skill = (await this.catalog(projects, signal)).skills.find(skill => skill.id === id);
    if (!skill) throw new Error('That installed skill changed or is no longer available. Refresh list_skills and use its exact identity.');
    if (skill.readRestriction) throw new Error(`${skill.readRestriction}${skill.compatibility.adapter ? ` Read ${skill.compatibility.adapter} from list_skills instead.` : ''}`);
    const verify = async () => {
      const current = await manifestIdentity(skill.directory, signal);
      if (current.id !== id || current.manifestHash !== skill.manifestHash) throw new Error('That installed skill changed during reading. Refresh list_skills and use its exact identity.');
    };
    await verify();
    const logical = resolve(skill.directory, path);
    const referenceRoot = skill.plugin?.directory ?? skill.directory;
    if (!inside(referenceRoot, logical)) throw new Error('Skill references must stay inside the selected skill directory or its declared plugin package.');
    const actual = await realpath(logical);
    if (!inside(referenceRoot, actual)) throw new Error('Skill reference links must stay inside the selected skill directory or its declared plugin package.');
    if (!(await stat(actual)).isFile()) throw new Error('Read a skill reference file rather than a directory.');
    const file = await open(actual, 'r');
    try {
      signal.throwIfAborted();
      const before = await file.stat(); if (!before.isFile()) throw new Error('Read a skill reference file rather than a directory.');
      if (offset > before.size) throw new Error('The skill reference byte offset is past the end of the file.');
      const buffer = Buffer.alloc(Math.min(length, before.size - offset)), part = await file.read(buffer, 0, buffer.length, offset), bytes = buffer.subarray(0, part.bytesRead);
      if (bytes.includes(0)) throw new Error('This skill reference is binary; use the task process tools for its format.');
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: offset + part.bytesRead < before.size }); }
      catch { throw new Error('This skill reference is not valid UTF-8 at that byte offset. Use the preceding nextOffset or inspect its encoding through the task process tools.'); }
      const after = await file.stat();
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || await realpath(logical) !== actual) throw new Error('The skill reference changed during reading. Refresh its catalog and read again.');
      await verify();
      signal.throwIfAborted();
      const nextOffset = offset + Buffer.byteLength(text);
      return { id, name: skill.name, compatibility: skill.compatibility, ...(skill.plugin ? { plugin: skill.plugin } : {}), path: relative(skill.directory, actual).replaceAll('\\', '/'), text, hash: digest(text), bytes: before.size, offset,
        fileVersion: digest(`${actual.toLowerCase()}\0${before.size}\0${before.mtimeMs}`),
        nextOffset, complete: nextOffset === before.size, authority: 'Apply relevant instructions within the owner task and available Ada tools.' };
    } finally { await file.close(); }
  }
}
