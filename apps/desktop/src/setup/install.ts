import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { RuntimeReleases } from '../../../server/src/self-change/releases.ts';
import { readInstallation, type Components } from '../installation.ts';
import { EngineState } from '../../../server/src/self-change/engine-state.ts';
import { EnginePackages } from '../../../server/src/self-change/engine-packages.ts';
import { createHash, randomUUID } from 'node:crypto';
import { retainedClient } from './retained-client.ts';
import { requirePreservedSource, type SourceUpdateChoice } from './source-preservation.ts';
import { requireStorageProtectionFile } from '../../../../packages/security/src/capability.ts';
import { withFileLock } from '../../../../packages/plugins/src/files.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { inspectPluginPreservation, requirePluginPreservation, commitPluginInstallation } from './plugin-preservation.ts';
import { applyInstallMigration, cacheInstallRecovery, installJournalPath, launchInstallRecovery, localServerRunning, moveInstallDirectory, prepareInstallJournal, prepareInstallMigration, recoverInstall, requireInstallSeal, restartInstalledServer, saveInstallJournal, sealInstallExecutables, stopInstalledServer, verifyInstalledAda, writeInstallMetadata, type InstallRecoveryHooks } from './install-recovery.ts';
import { hasRunningInstalledAda, type AdaProcess } from './running-ada.ts';

const run = promisify(execFile);

function within(parent: string, child: string) {
  const path = relative(resolve(parent), resolve(child));
  if (!path || path === '..' || path.startsWith(`..${sep}`) || resolve(path) === path) throw new Error('Invalid installer destination.');
}

async function runningInstalledAda(target: string) {
  const script = String.raw`Get-CimInstance Win32_Process -Filter "Name='Ada.exe'" | Select-Object @{n='Id';e={$_.ProcessId}},@{n='ParentId';e={$_.ParentProcessId}},@{n='Path';e={$_.ExecutablePath}},@{n='ElectronChild';e={$_.CommandLine -match '(?:^|\s)"?--type=(?:renderer|gpu-process|utility|crashpad-handler)(?:"|\s|$)'}} | ConvertTo-Json -Compress`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  if (!stdout.trim()) return false;
  const parsed = JSON.parse(stdout) as AdaProcess | AdaProcess[];
  return hasRunningInstalledAda(Array.isArray(parsed) ? parsed : [parsed], target, { pid: process.pid, executable: process.execPath });
}

async function files(root: string, path = root): Promise<Array<{ path: string; size: number }>> {
  const found: Array<{ path: string; size: number }> = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) found.push(...await files(root, child));
    else if (entry.isFile()) found.push({ path: child, size: (await stat(child)).size });
  }
  return found;
}

export async function installAda(source: string, data: string, report: (percent: number, label: string) => void, updates: Components = { client: true, server: true }, sourceChoice: SourceUpdateChoice = { mode: 'preserve' }, hooks: InstallRecoveryHooks = {}) {
  return withFileLock(join(data, 'setup-recovery', 'install.lock'), () => install(source, data, report, updates, sourceChoice, hooks));
}
async function install(source: string, data: string, report: (percent: number, label: string) => void, updates: Components, sourceChoice: SourceUpdateChoice, hooks: InstallRecoveryHooks) {
  if (!updates || typeof updates.client !== 'boolean' || typeof updates.server !== 'boolean' || !updates.client && !updates.server) throw new Error('Choose a client, a server, or both.');
  const existing = await readInstallation(data);
  const present = await stat(join(data, 'app', 'Ada.exe')).then(() => true, () => false);
  const target = join(data, 'app');
  const targetExists = await stat(target).then(entry => entry.isDirectory(), () => false);
  const installedServer = existing.components.server && (present || await stat(join(target, 'resources/server/node.exe')).then(entry => entry.isFile(), () => false));
  const components = { client: updates.client || present && existing.components.client, server: updates.server || installedServer };
  const staging = join(data, `app.setup-${process.pid}-${randomUUID()}`);
  for (const path of [target, staging]) within(data, path);
  if (resolve(source).toLowerCase() === resolve(target).toLowerCase()) throw new Error('Run the installer, not the installed application.');
  const desktopRunning = hooks.runningDesktop ?? runningInstalledAda;
  if (await desktopRunning(target)) throw new Error('Ada is still open. Choose Quit desktop from its tray icon, then try again.');
  if ((present || await stat(join(data, 'installation.json')).then(() => true, () => false)) && existing.components.server && !updates.server) {
    for (const path of ['resources/server/node.exe', 'resources/server/main.cjs']) {
      if (!await stat(join(target, path)).then(entry => entry.isFile(), () => false)) throw new Error('The installed local server is incomplete. Update both components to repair it before replacing the shared app folder.');
    }
  }
  await requirePreservedSource(source, data, sourceChoice);
  if (updates.server) await requireStorageProtectionFile(data, join(source, 'resources', 'server', 'runtime.json'));
  if (updates.client) await requireStorageProtectionFile(data, join(source, 'resources', 'app', 'desktop.json'));
  report(3, 'Preparing the update');
  const prepared = sourceChoice.mode === 'preserve' ? sourceChoice.prepared : undefined;
  if (prepared?.namespace === 'desktop-plugins' && (!updates.client || updates.server)) throw new Error('A prepared desktop composition can update only this PC client. It cannot administer a connected server.');
  const plugins = await inspectPluginPreservation(source, data, prepared);
  await requirePluginPreservation(source, data, plugins, updates, prepared, sourceChoice.mode === 'replace');
  const releases = new RuntimeReleases(data);
  const selected = await releases.selection();
  const engines = new EngineState(data), engine = await engines.selection();
  const requireSelections = async () => {
    if (canonical(await releases.selection()) !== canonical(selected) || canonical(await engines.selection()) !== canonical(engine)) throw new Error('The selected runtime or engine changed during Setup. Review the update again.');
    if ((await engines.handoffs()).some(value => !['committed', 'failed'].includes(value.phase))) throw new Error('Finish the active Ada engine handoff before installing an update.');
  };
  if ((await engines.handoffs()).some(value => !['committed', 'failed'].includes(value.phase))) throw new Error('Finish the active Ada engine handoff before installing an update.');
  if (updates.server && engine?.current) {
    const active = await new EnginePackages(data).verify(engine.current);
    const incoming = JSON.parse(await readFile(join(source, 'resources', 'server', 'runtime.json'), 'utf8')) as { schema: number };
    if (active.manifest.schema > incoming.schema) throw new Error('This installer cannot open your current server data. Download a newer Ada installer.');
  }
  if (selected?.current) {
    const active = await releases.verify(selected.current);
    const incoming = JSON.parse(await readFile(join(source, 'resources', 'server', 'runtime.json'), 'utf8')) as { schema?: number };
    if (updates.server && (typeof incoming.schema !== 'number' || active.release.metadata.schema > incoming.schema)) throw new Error('This installer cannot open your current data version. Download a newer Ada installer.');
  }
  await mkdir(data, { recursive: true });
  await rm(staging, { recursive: true, force: true });
  const serverFile = (path: string) => ['resources/server/', 'resources/manager/', 'resources/development/'].some(prefix => path.startsWith(prefix));
  const launcherFile = (path: string) => ['Uninstall.exe', 'resources/app/main.cjs', 'resources/app/main.cjs.map'].includes(path);
  const selectedFiles = new Map<string, { path: string; size: number; relative: string }>();
  const include = async (root: string, prefix: string, accept: (path: string) => boolean) => {
    for (const item of await files(root)) {
      const path = prefix + relative(root, item.path).split(sep).join('/');
      if (accept(path)) selectedFiles.set(path, { ...item, relative: path });
    }
  };
  await include(source, '', path => serverFile(path) ? updates.server : !present || updates.client || launcherFile(path));
  if (!selectedFiles.has('Uninstall.exe') && targetExists) {
    const path = join(target, 'Uninstall.exe'), retained = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (retained) {
      if (!retained.isFile() || retained.isSymbolicLink()) throw new Error('The installed uninstaller is not a regular file. Run official Setup to repair it.');
      selectedFiles.set('Uninstall.exe', { path, size: retained.size, relative: 'Uninstall.exe' });
    }
  }
  if (present || installedServer) {
    if (!updates.server) await include(target, '', serverFile);
    if (!updates.client) {
      const client = await retainedClient(data, target, engine?.current ?? null, selected?.current ?? null);
      await include(client.root, '', path => !serverFile(path) && !launcherFile(path) && path !== 'release.json');
      if (client.overlay) await include(client.overlay, 'resources/app/', path => !launcherFile(path));
      if (client.pluginHostOverlay) {
        for (const path of selectedFiles.keys()) if (path.startsWith('resources/plugin-host/')) selectedFiles.delete(path);
        await include(client.pluginHostOverlay, 'resources/plugin-host/', () => true);
      }
    }
  }
  const items = [...selectedFiles.values()];
  const total = items.reduce((sum, item) => sum + item.size, 0);
  let copied = 0;
  const journal = await prepareInstallJournal(data, { source: resolve(source), target, staging, previous: targetExists, updates, components, installation: existing,
    wasRunning: await localServerRunning(data, existing.components.server && (installedServer || updates.server)), ...(plugins ? { plugins } : {}), ...(prepared ? { prepared } : {}), replace: sourceChoice.mode === 'replace',
    ...(!updates.server && components.server ? { serverRuntime: selected?.current ? (await releases.verify(selected.current)).root : engine?.current ? join((await new EnginePackages(data).verify(engine.current)).root, 'resources/server') : join(target, 'resources/server') } : {}) });
  const point = async (name: string) => { await hooks.point?.(name, journal); };
  const metadata = async (path: string, value: unknown) => { await writeInstallMetadata(data, journal, path, value); await point(`after-metadata:${path}`); };
  try {
    if (canonical(await readInstallation(data)) !== canonical(existing)) throw new Error('Installation settings changed during Setup. Review the update again.');
    await requireSelections();
    if (hooks.worker !== false) { await cacheInstallRecovery(data, journal); await launchInstallRecovery(data, journal); }
    for (const item of items) {
      const destination = join(staging, item.relative);
      within(staging, destination);
      await mkdir(join(destination, '..'), { recursive: true });
      await copyFile(item.path, destination);
      copied += item.size;
      report(5 + Math.round(87 * copied / Math.max(total, 1)), 'Copying Ada');
    }
    await sealInstallExecutables(data, journal);
    await requirePreservedSource(source, data, sourceChoice);
    await requirePluginPreservation(source, data, plugins, updates, prepared, sourceChoice.mode === 'replace');
    await requireInstallSeal(data, journal);
    if (updates.server && present && await stat(join(data, 'ada.sqlite')).then(() => true, () => false)) {
      let oldRoot = engine?.current ? (await new EnginePackages(data).verify(engine.current)).root : target;
      const oldMetadata = selected?.current ? (await releases.verify(selected.current)).release.metadata : JSON.parse(await readFile(join(oldRoot, 'resources/server/runtime.json'), 'utf8'));
      const incoming = JSON.parse(await readFile(join(source, 'resources/server/runtime.json'), 'utf8'));
      if (oldMetadata.schema !== incoming.schema) {
        if (selected?.current) {
          const previousRuntime = await releases.verify(selected.current), frozen = join(dirname(installJournalPath(data, journal.id)), 'schema-previous');
          const retain = async (path: string, destination: string) => { await mkdir(dirname(destination), { recursive: true }); await copyFile(path, destination); };
          for (const item of await files(oldRoot)) await retain(item.path, join(frozen, relative(oldRoot, item.path)));
          for (const item of previousRuntime.release.files) if (!item.path.startsWith('desktop/') && !item.path.startsWith('development/')) await retain(join(previousRuntime.root, item.path), join(frozen, 'resources/server', item.path));
          oldRoot = frozen;
        }
        report(93, 'Checking your data before updating');
        await prepareInstallMigration(data, journal, oldMetadata.schema < incoming.schema ? oldRoot : source, oldMetadata.schema < incoming.schema ? source : oldRoot, oldMetadata.schema < incoming.schema ? 'forward' : 'reverse');
      }
    }
    await point('before-stop');
    await requireSelections();
    await requireInstallSeal(data, journal);
    journal.phase = 'quiescing'; await saveInstallJournal(data, journal);
    if (existing.components.server && (installedServer || updates.server)) {
      await metadata('installation.json', { ...existing, serverPaused: true });
      try {
        if (hooks.stop) await hooks.stop(journal);
        else await stopInstalledServer(data, journal);
      } catch (error) {
        if ((error as { code?: number }).code === 20) throw new Error('This older Ada server cannot stop through Setup. Close the server or restart Windows, then run Setup again. Installed files and adopted source were preserved.');
        throw new Error("Ada's background server could not stop. Quit Ada and try again.", { cause: error });
      }
    }
    journal.phase = 'quiesced'; await saveInstallJournal(data, journal); await point('after-stop');
    await requireSelections();
    await requireInstallSeal(data, journal);
    await requirePreservedSource(source, data, sourceChoice);
    await requirePluginPreservation(source, data, plugins, updates, prepared, sourceChoice.mode === 'replace');
    if (await desktopRunning(target)) throw new Error('Ada opened during the update. Quit it from the tray, then try again.');
    report(94, 'Finishing the update');
    journal.phase = 'swapping'; await saveInstallJournal(data, journal);
    if (targetExists) await moveInstallDirectory(target, journal.backup);
    await point('after-backup-rename');
    await moveInstallDirectory(staging, target);
    journal.phase = 'swapped'; await saveInstallJournal(data, journal); await point('after-app-rename');
    if (journal.migration) report(95, 'Updating your data');
    await applyInstallMigration(data, journal);
    journal.phase = 'metadata'; await saveInstallJournal(data, journal);
    if (selected?.current && updates.server) await metadata('runtime-releases/active.json', { version: 1, current: null, previous: selected.current, provisional: false, checkpointId: selected.checkpointId, adoptedAt: new Date().toISOString(), recoveryReason: 'Setup activated the installed version. The previous self-updated version is available to restore.' });
    if (selected?.current && updates.client && !updates.server) {
      await metadata('desktop/runtime-installed.json', { reference: selected.current });
    }
    if (updates.server) {
      const engineMetadata = async (path: string, value: unknown) => { await metadata(path, value); await metadata(path + '.recovery', { value, hash: createHash('sha256').update(JSON.stringify(value)).digest('hex') }); };
      if (engine?.current) await engineMetadata('engine-releases/active.json', { version: 1, current: null, previous: engine.current, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() });
      await engineMetadata('engine-releases/installed.json', { node: join(target, 'resources', 'server', 'node.exe'), server: join(target, 'resources', 'server', 'main.cjs'), desktop: join(target, 'Ada.exe') });
    } else if (updates.client && engine?.current) {
      await metadata('desktop/engine-installed.json', { reference: engine.current });
    }
    await point('after-metadata');
    await commitPluginInstallation(source, data, plugins, updates, prepared, sourceChoice.mode === 'replace', async namespace => { await saveInstallJournal(data, journal); await point(`after-plugin-${namespace}`); });
    await metadata('installation.json', { ...existing, version: 1, components });
    journal.phase = 'confirming'; await saveInstallJournal(data, journal); await point('before-confirmation');
    report(97, 'Checking Ada startup');
    if (hooks.verify) await hooks.verify(journal); else await verifyInstalledAda(data, journal);
    report(98, 'Starting Ada');
    if (hooks.restart) await hooks.restart(journal); else await restartInstalledServer(data, journal);
    journal.phase = 'confirmed'; await saveInstallJournal(data, journal); await point('after-confirmation');
    report(98, 'Updating shortcuts');
    return { target, backup: targetExists ? journal.backup : null, retainBackup: true, restartRequired: false, components, transactionId: journal.id };
  } catch (error) {
    journal.error = error instanceof Error ? error.message : 'Setup failed.'; await saveInstallJournal(data, journal);
    try { await recoverInstall(data, journal.id, hooks); }
    catch (recovery) { throw new Error(`${journal.error} Recovery is stopped: ${recovery instanceof Error ? recovery.message : 'unknown failure'}. Retained files are in ${join(data, 'setup-recovery', journal.id)}.`, { cause: error }); }
    throw error;
  } finally {
    if (journal.phase === 'confirmed' || journal.phase === 'restored') await rm(staging, { recursive: true, force: true });
  }
}
