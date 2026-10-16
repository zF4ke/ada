import { app } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { EngineState } from '../../server/src/self-change/engine-state.ts';
import { EnginePackages } from '../../server/src/self-change/engine-packages.ts';
import { requireStorageProtection, requireStorageProtectionFile } from '../../../packages/security/src/capability.ts';
import { sameRelease } from '../../server/src/self-change/releases.ts';
import type { ReleaseReference } from '../../../packages/protocol/src/self-change.ts';
import { processEnvironment } from '../../server/src/work/process.ts';
import { engineDelay } from '../../server/src/self-change/engine-handoff.ts';
import { roleStatus, type DesktopLaunchRole } from './launch-role.ts';

export type DesktopEngineRequest = { version: 1; id: string; nonce: string; previousPid: number; target: string; fallback: string; reference: ReleaseReference | null; role?: DesktopLaunchRole };
export class DesktopEngine {
  private readonly state: EngineState;
  private reference: ReleaseReference | null = null;
  private cached?: { reference: ReleaseReference; executable: string };
  private readonly nonce = randomUUID();
  constructor(private readonly directory: string, private readonly role: DesktopLaunchRole = 'client') { this.state = new EngineState(directory); }
  async target() {
    const selected = await this.state.selection(), reference = selected?.current ?? null;
    const failed = await this.state.read<{ reference: ReleaseReference | null }>(join(this.state.root, `${roleStatus(this.role)}-failed.json`));
    const installedClient = await this.state.read<{ reference: ReleaseReference | null }>(join(this.directory, 'desktop', 'engine-installed.json'));
    let fallback = Boolean(reference && (failed && sameRelease(failed.reference, reference) || installedClient && sameRelease(installedClient.reference, reference)));
    if (!selected) return null;
    const installed = await this.state.installation();
    await requireStorageProtectionFile(this.directory, join(installed.desktop, '..', 'resources', 'app', 'desktop.json'));
    let executable = installed.desktop;
    if (reference && !fallback) {
      try {
        if (!this.cached || !sameRelease(this.cached.reference, reference)) {
          const packaged = await new EnginePackages(this.directory).verify(reference); requireStorageProtection(this.directory, packaged.manifest);
          this.cached = { reference, executable: join(packaged.root, 'Ada.exe') };
        }
        executable = this.cached.executable;
      } catch (error) {
        fallback = true;
        await this.state.write(join(this.state.root, `${roleStatus(this.role)}-failed.json`), { reference, error: error instanceof Error ? error.message : 'Desktop package verification failed.' });
      }
    }
    this.reference = fallback ? null : reference;
    return resolve(executable).toLowerCase() === resolve(process.execPath).toLowerCase() ? null : { executable, fallback: installed.desktop, reference: this.reference };
  }
  async redirect(target: { executable: string; fallback: string; reference: ReleaseReference | null }) {
    const id = randomUUID(), nonce = randomUUID();
    const request: DesktopEngineRequest = { version: 1, id, nonce, previousPid: process.pid, target: target.executable, fallback: target.fallback, reference: target.reference, role: this.role };
    await this.state.write(this.state.path(id, 'desktop-request.json'), request, true);
    const installed = await this.state.installation();
    const selected = target.reference ? (await new EnginePackages(this.directory).verify(target.reference)).root : null;
    const node = selected ? join(selected, 'resources/server/node.exe') : installed.node;
    const worker = selected ? join(selected, 'resources/server/engine-desktop-worker.cjs') : join(installed.server, '..', 'engine-desktop-worker.cjs');
    const child = spawn(node, [worker, this.directory, id], {
      detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment(),
    });
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
    const until = Date.now() + 10_000;
    while (!await this.state.read(this.state.path(id, 'desktop-worker-ready.json'))) {
      if (child.exitCode !== null || Date.now() >= until) { child.kill(); throw new Error('The desktop handoff worker could not start.'); }
      await engineDelay(50);
    }
    app.quit();
  }
  async report() {
    const selected = await this.state.selection();
    await this.state.write(join(this.state.root, `${roleStatus(this.role)}-status.json`), { role: this.role, reference: this.reference, pid: process.pid, observedAt: new Date().toISOString(), nonce: this.nonce, handoffId: selected?.handoffId });
  }
  async ready() {
    await this.report();
    const index = process.argv.indexOf('--ada-engine-desktop');
    if (index < 0) return;
    const id = process.argv[index + 1], nonce = process.argv[index + 2];
    if (!id || !nonce) throw new Error('Invalid desktop engine handoff.');
    const request = await this.state.read<DesktopEngineRequest>(this.state.path(id, 'desktop-request.json'));
    if (!request || request.nonce !== nonce || (request.role ?? 'client') !== this.role) throw new Error('The desktop engine handoff changed.');
    await this.state.write(this.state.path(id, 'desktop-ready.json'), { role: this.role, nonce, pid: process.pid, reference: this.reference, at: new Date().toISOString() });
  }
}
