import { readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RuntimeReleases, sameRelease } from '../../server/src/self-change/releases.ts';
import type { ReleaseReference } from '../../../packages/protocol/src/self-change.ts';
import type { DesktopLaunchRole } from './launch-role.ts';
import { requireStorageProtection } from '../../../packages/security/src/capability.ts';

/** Desktop code follows the sealed server release while keeping the installed launcher available. */
export class DesktopRuntime {
  private readonly releases: RuntimeReleases;
  private cached?: { reference: ReleaseReference; selected: { reference: ReleaseReference; entry: string } | null };
  constructor(private readonly directory: string, private readonly electron: string, private readonly role: DesktopLaunchRole = 'client') { this.releases = new RuntimeReleases(directory); }
  private folder() { return join(this.directory, this.role === 'client' ? 'desktop' : this.role === 'manager' ? 'server-manager' : 'server-start'); }
  private path(name: string) { return join(this.folder(), `runtime-${name}.json`); }
  private async read(name: string): Promise<ReleaseReference | null> {
    try { return JSON.parse(await readFile(this.path(name), 'utf8')).reference; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  private async save(name: string, reference: ReleaseReference) {
    await mkdir(this.folder(), { recursive: true });
    const temporary = `${this.path(name)}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ reference, at: new Date().toISOString() })); await rename(temporary, this.path(name));
  }
  async selected() {
    const reference = (await this.releases.selection())?.current;
    if (!reference || sameRelease(reference, await this.read('failed')) || sameRelease(reference, await this.read('installed'))) return null;
    if (this.cached && sameRelease(reference, this.cached.reference)) return this.cached.selected;
    const verified = await this.releases.verify(reference);
    requireStorageProtection(this.directory, verified.release.metadata.desktop);
    if (!verified.release.metadata.desktop) { this.cached = { reference, selected: null }; return null; }
    if (verified.release.metadata.desktop.electron !== this.electron) throw new Error('This desktop update requires a different Electron executable.');
    const selected = { reference, entry: join(verified.root, 'desktop', this.role === 'client' ? 'desktop-entry.cjs' : 'manager-entry.cjs') };
    this.cached = { reference, selected }; return selected;
  }
  async begin() {
    const interrupted = await this.read('booting');
    if (interrupted) { await this.failed(interrupted); await this.ready(); }
    const selected = await this.selected();
    if (selected) await this.save('booting', selected.reference);
    return selected;
  }
  async failed(reference: ReleaseReference) { await this.save('failed', reference); }
  async ready() { await unlink(this.path('booting')).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  async report(reference: ReleaseReference | null, error?: string) {
    const failed = await this.read('failed'), current = (await this.releases.selection())?.current;
    if (!error && !reference && failed && current && sameRelease(failed, current)) error = 'The desktop update failed. The installed interface is running.';
    await mkdir(this.folder(), { recursive: true });
    const temporary = `${this.path('status')}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ reference, pid: process.pid, observedAt: new Date().toISOString(), ...(error ? { error } : {}) }));
    await rename(temporary, this.path('status'));
  }
}
