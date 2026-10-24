import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { unlink, realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { startServer } from './http.ts';
import { PluginCompositionHandoff } from './self-change/plugin-handoff.ts';
import { RuntimeHost, type RuntimeServer } from './self-change/host.ts';
import { EngineHost } from './self-change/engine-host.ts';
import { EngineState, type EngineHandoff } from './self-change/engine-state.ts';
import { engineDelay, type EngineCommand, type EngineReady } from './self-change/engine-handoff.ts';
import { routeEngineStartup } from './self-change/engine-startup.ts';
import { readInstallation } from '../../desktop/src/installation.ts';
import { assertHomeAvailable } from './home-availability.ts';
import { startupReporter, startupFailure, startupAttemptId } from './startup-status.ts';
import { Persistence } from './persistence.ts';
import { recoverToolkitRuns } from './toolkit/runs.ts';
import { protectDataDirectory, validateDataDirectory } from './security/data-directory.ts';
import { activateDataProtection } from './security/data-protection.ts';
import { requireStorageProtectionFile } from '../../../packages/security/src/capability.ts';
import { assertInstallAvailable } from '../../desktop/src/setup/install-recovery.ts';

const reportStartup = startupReporter(process.argv[2], process.argv.slice(3));
async function main() {
  process.env.ADA_ENABLE_DEVICES = '1';
  const directory = process.argv[2];
  if (!directory) throw new Error('A local data directory is required.');
  await validateDataDirectory(directory);
  await assertInstallAvailable(directory);
  await reportStartup('protecting-data');
  let protectionReports = Promise.resolve();
  try {
    await protectDataDirectory(resolve(directory), value => {
      protectionReports = protectionReports.then(() => reportStartup('protecting-data', undefined, value));
    });
  } finally { await protectionReports; }
  const dataDirectory = await realpath(resolve(directory));
  await reportStartup('checking-home');
  await assertHomeAvailable(dataDirectory);
  const installation = await readInstallation(dataDirectory);
  if (installation.serverPaused || !installation.components.server) throw new Error('Ada Server is stopped. Start it from the server manager.');
  process.env.ADA_SERVER_ROLE = installation.components.client ? 'client-server' : 'server';
  const engineState = new EngineState(dataDirectory);
  const handoffId = process.argv[3] === '--engine-handoff' ? process.argv[4] : undefined;
  let awaitingHandoff = Boolean(handoffId);
  if (!handoffId && await routeEngineStartup(dataDirectory, __filename)) return;
  // The OS releases this ownership lock on process exit, including forced exit.
  // A stale PID/lock file can never authorize a second coordinator.
  const name = createHash('sha256').update(dataDirectory.toLowerCase()).digest('hex').slice(0, 24);
  const ownership = createServer(socket => socket.destroy());
  await new Promise<void>((accept, reject) => {
    ownership.once('error', reject);
    ownership.listen(String.raw`\\.\pipe\ada-${name}`, accept);
  });
  await reportStartup('opening-storage');
  await requireStorageProtectionFile(dataDirectory, join(__dirname, 'runtime.json'));
  await activateDataProtection(dataDirectory);
  const recovery = new Persistence(join(dataDirectory, 'ada.sqlite'));
  try { await recovery.ready; await reportStartup('recovering-work'); await recoverToolkitRuns(dataDirectory, recovery); }
  finally { await recovery.close(); }
  const descriptor = join(dataDirectory, 'connection.json');
  const side = process.argv[5], nonce = process.argv[6];
  if (handoffId && (side !== 'candidate' && side !== 'previous' || !nonce || !/^[a-f0-9-]{36}$/.test(nonce))) throw new Error('Invalid engine startup command.');
  let handoff: EngineHandoff | null = null;
  if (handoffId) {
    handoff = await engineState.read<EngineHandoff>(engineState.path(handoffId, 'state.json'));
    if (!handoff || !['starting', 'restoring'].includes(handoff.phase)) throw new Error('The engine handoff is not awaiting a coordinator.');
  }
  const publish = async (server: RuntimeServer) => {
    await reportStartup('listening');
    await engineState.write(descriptor, { ...server.connection, startupAttemptId: startupAttemptId(process.argv.slice(3)) });
  };
  const engineHost = new EngineHost(dataDirectory, { node: process.execPath, server: __filename, desktop: resolve(__dirname, '../../Ada.exe') }, async server => {
    await server.close(); await unlink(descriptor).catch(() => undefined);
    await new Promise<void>(resolve => ownership.close(() => resolve())); process.exit(0);
  });
  const host = new RuntimeHost(dataDirectory, startServer, async server => {
    if (handoffId && awaitingHandoff) await engineState.write(engineState.path(handoffId, `${side}-ready.json`), { handoffId, side, nonce, connection: server.connection } as EngineReady);
    else await publish(server);
  }, undefined, server => engineHost.poll(server), () => shutdownAndExit());
  let shuttingDown: Promise<void> | undefined;
  let exitRequested = false;
  const shutdown = () => shuttingDown ??= (async () => {
    await host.close();
    await unlink(descriptor).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await new Promise<void>((accept, reject) => ownership.close(error => error ? reject(error) : accept()));
  })();
  const shutdownAndExit = async () => { exitRequested = true; await shutdown(); process.exit(0); };
  const signalShutdown = () => {
    shutdownAndExit().catch(error => { console.error(error instanceof Error ? error.message : 'Server shutdown failed.'); process.exit(1); });
  };
  try {
    await reportStartup('starting-runtime');
    const pluginHandoff=handoffId&&side==='candidate'&&handoff?.request.pluginComposition?(await new PluginCompositionHandoff(dataDirectory).read(handoffId))?.startup:undefined;
    const server = await host.start({ suspended: true, ...(pluginHandoff?{pluginHandoff}:{}), initialOnly: Boolean(handoffId) && side === 'candidate' && !handoff?.startup });
    process.once('SIGTERM', signalShutdown);
    process.once('SIGINT', signalShutdown);
    if (!handoffId) {
      await assertHomeAvailable(dataDirectory);
      if ((await readInstallation(dataDirectory)).serverPaused) { await shutdown(); throw new Error('Ada Server is stopped. Start it from the server manager.'); }
      await host.resume();
      await reportStartup('ready');
    }
    if (handoffId) {
      const until = Date.now() + 120_000;
      while (Date.now() < until) {
        const command = await engineState.read<EngineCommand>(engineState.path(handoffId, `${side}-command.json`));
        if (command && command.nonce === nonce) {
          if (command.action === 'close') { await shutdownAndExit(); return; }
          if (command.action === 'resume' && awaitingHandoff) { awaitingHandoff = false; await host.resume(); await publish(server); }
        }
        if (!awaitingHandoff) {
          const state = await engineState.read<EngineHandoff>(engineState.path(handoffId, 'state.json'));
          if (state?.phase === 'committed' || state?.phase === 'failed') return;
        }
        await engineDelay(100);
      }
      if (awaitingHandoff) { await shutdown(); throw new Error('The engine handoff did not confirm activation.'); }
    }
  } catch (error) {
    await shutdown();
    if (exitRequested) return;
    throw error;
  }
}
main().catch(async error => { await reportStartup('failed', startupFailure(error)).catch(() => undefined); console.error(error instanceof Error ? error.message : 'Server startup failed.'); process.exit(1); });
