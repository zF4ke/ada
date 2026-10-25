import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { mkdir, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { samePlugin } from '../../../packages/plugins/src/identity.ts';
import type { PluginRef } from '../../../packages/protocol/src/plugins.ts';
import type { PluginInstalled } from '../../../packages/protocol/src/plugins.ts';
import { validateTheme, type ThemeSelection, type ThemeState } from '../../../packages/protocol/src/theme.ts';
import { readStoredFile, writeStoredFile } from '../../../packages/security/src/files.ts';

/** Theme choice belongs to this desktop, independently of the connected server. */
export class ThemeService extends EventEmitter {
  private state: ThemeState = { selection: null, theme: null };
  private generation = 0;
  private desired: ThemeSelection | null = null;
  private tail: Promise<void> = Promise.resolve();
  constructor(private readonly directory: string, private readonly installed: () => Promise<PluginInstalled[]>) { super(); }
  current(): ThemeState { return structuredClone(this.state); }
  private async resolve(selection: ThemeSelection | null): Promise<ThemeState> {
    if (selection === null) return { selection: null, theme: null };
    if (!selection || typeof selection.themeId !== 'string' || typeof selection.package?.id !== 'string' || typeof selection.package?.version !== 'string' || !/^[a-f0-9]{64}$/.test(selection.package?.digest)) throw new Error('Choose an installed theme.');
    const plugin = (await this.installed()).find(item => item.reference.id === selection.package.id && item.reference.version === selection.package.version && item.reference.digest === selection.package.digest);
    const theme = plugin?.manifest.contributes.themes?.find(item => item.id === selection.themeId);
    if (!theme || !plugin!.manifest.hosts.includes('desktop')) throw new Error('This theme package is unavailable. Ada is using its default appearance.');
    return { selection: structuredClone(selection), theme: validateTheme(theme) };
  }
  async initialize() {
    const generation = ++this.generation;
    try {
      const text = await readStoredFile(join(this.directory, 'desktop', 'theme.json'));
      const saved = JSON.parse(text.toString('utf8')) as { format: number; selection: ThemeSelection | null };
      if (saved.format !== 1) throw new Error('Unsupported theme selection.');
      this.desired = saved.selection;
      const state = await this.resolve(saved.selection);
      if (generation === this.generation) this.publish(state);
    } catch (error) {
      if (generation === this.generation && (error as NodeJS.ErrnoException).code !== 'ENOENT') this.publish({ selection: this.desired, theme: null, error: 'The saved theme could not be loaded. Ada is using its default appearance.' });
    }
  }
  async refresh() {
    const generation = ++this.generation, selection = this.desired;
    try { const state = await this.resolve(selection); if (generation === this.generation) this.publish(state); }
    catch { if (generation === this.generation) this.publish({ selection, theme: null, error: 'The selected theme is unavailable. Ada is using its default appearance.' }); }
  }
  select(selection: ThemeSelection | null): Promise<ThemeState> { return this.change(() => selection); }
  replacePackage(previous: PluginRef, next: PluginRef): Promise<ThemeState> {
    return this.change(() => this.desired && samePlugin(this.desired.package, previous) ? { ...this.desired, package: next } : undefined);
  }
  private change(resolveSelection: () => ThemeSelection | null | undefined): Promise<ThemeState> {
    const run = this.tail.then(async () => {
      const selection = resolveSelection();
      if (selection === undefined) return;
      const state = await this.resolve(selection), temporary = join(this.directory, 'desktop', `theme.${randomUUID()}.next`);
      await mkdir(join(this.directory, 'desktop'), { recursive: true });
      try { await writeStoredFile(temporary, Buffer.from(JSON.stringify({ format: 1, selection: state.selection }))); await rename(temporary, join(this.directory, 'desktop', 'theme.json')); }
      finally { await rm(temporary, { force: true }); }
      this.generation++;
      this.desired = state.selection;
      this.publish(state);
    });
    this.tail = run.catch(() => undefined);
    return run.then(() => this.current());
  }
  private publish(state: ThemeState) { this.state = state; this.emit('change', this.current()); }
}
