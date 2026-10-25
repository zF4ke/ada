import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection, createServer, type Server } from 'node:net';
import { realpath } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readInstallation } from './installation.ts';
import { assertHomeAvailable } from '../../server/src/home-availability.ts';
import { EngineState } from '../../server/src/self-change/engine-state.ts';
import { RuntimeReleases } from '../../server/src/self-change/releases.ts';
import { ownershipName, coordinatorPresent } from '../../server/src/self-change/engine-handoff.ts';
import { readStartupStatus, saveStartupStatus, updateStartupStatus, type StartupFailure } from '../../server/src/startup-status.ts';
import type { Connection } from '../../../packages/protocol/src/index.ts';
import { dataDirectoryPolicy } from '../../server/src/security/data-directory.ts';
import { schemaMigrationPolicy } from '../../../packages/protocol/src/schema-migration.ts';

// Two credential recovery operations can each take 15 seconds. Readiness must cover recovery as well as process creation.
export const serverStartupPolicy = { initializationTimeoutMs: 60_000, handoffTimeoutMs: 180_000, schemaHandoffTimeoutMs: schemaMigrationPolicy.workerMs * 3 + 180_000, inactivityTimeoutMs: 45_000, protectionTimeoutMs: dataDirectoryPolicy.timeoutMs, pollIntervalMs: 100, ownershipReplyTimeoutMs: 1500, maximumIdentityCharacters: 37 };
const pending = new Map<string, Promise<Connection>>();
const delay = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

async function allowed(directory: string) {
  await assertHomeAvailable(directory);
  const installation = await readInstallation(directory);
  if (!installation.components.server || installation.serverPaused) throw new Error('Ada Server is stopped. Start it from the server manager.');
}

async function currentStartupOwner(address: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(address);
    let reply = '';
    const finish = (identity?: string, error?: Error) => { socket.destroy(); if (error) reject(error); else resolve(identity); };
    socket.setTimeout(serverStartupPolicy.ownershipReplyTimeoutMs, () => finish(undefined, new Error('Ada Server startup ownership did not respond.')));
    socket.once('error', error => {
      if (['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes((error as NodeJS.ErrnoException).code ?? '')) finish();
      else finish(undefined, error);
    });
    socket.once('end', () => finish());
    socket.once('close', () => finish());
    socket.on('data', chunk => {
      reply += chunk;
      if (/^[a-f0-9-]{36}\n$/.test(reply)) finish(reply.trim());
      else if (reply.length > serverStartupPolicy.maximumIdentityCharacters) finish(undefined, new Error('Ada Server startup ownership returned an invalid identity.'));
    });
  });
}

async function ownStartup(directory: string, attemptId: string): Promise<{ listener?: Server; attemptId: string }> {
  const address = `${await ownershipName(directory, 'handoff')}-server-startup`;
  const deadline = Date.now() + serverStartupPolicy.ownershipReplyTimeoutMs;
  while (Date.now() < deadline) {
    const listener = createServer(socket => { socket.on('error', () => {}); socket.end(`${attemptId}\n`); });
    try {
      await new Promise<void>((resolve, reject) => { listener.once('error', reject); listener.listen(address, resolve); });
      return { listener, attemptId };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error; }
    const active = await currentStartupOwner(address);
    if (active) return { attemptId: active };
  }
  throw new Error('Ada Server startup ownership could not be acquired.');
}

function failureMessage(code: StartupFailure, exitCode?: number): string {
  if (code === 'storage_failure') return 'Ada Server could not open its retained data with this storage engine. Check the installed runtime before retrying.';
  if (code === 'home_unavailable') return 'Ada Server cannot start while its home is stopped or being transferred. Check the server manager.';
  if (code === 'launch_failed') return 'Ada Server could not launch its bundled Node runtime. Repair the desktop installation.';
  if (code === 'startup_stalled') return 'Ada Server stopped making progress during startup. Check server-startup.json in its data folder before retrying.';
  if (code === 'startup_timed_out') return 'Ada Server did not finish startup within its recovery window. Check server-startup.json in its data folder before retrying.';
  return `Ada Server exited before it became ready${exitCode === undefined ? '' : ` (exit ${exitCode})`}. Check the installation and retained data before retrying.`;
}

async function start(directory: string, nodePath: string, entryPath: string, connect: () => Promise<Connection>): Promise<Connection> {
  await allowed(directory);
  const engines = new EngineState(directory);
  const unfinished = (await engines.handoffs()).filter(value => !['committed', 'failed'].includes(value.phase));
  if (!unfinished.length) {
    let connection: Connection | undefined;
    try { connection = await connect(); } catch { /* Start or join the coordinator. */ }
    if (connection) {
      // Health alone cannot identify an old attempt. Require this descriptor's launch nonce and PID.
      const status = await readStartupStatus(directory);
      if (status && status.phase !== 'ready' && status.attemptId === connection.startupAttemptId && Number.isSafeInteger(connection.pid) && connection.pid > 0 && status.serverPid === connection.pid) {
        await updateStartupStatus(directory, status.attemptId, { phase: 'ready' }).catch(() => console.warn('Ada Server startup diagnostics could not be retained. Readiness was verified.'));
      }
      return connection;
    }
  }
  const ownership = await ownStartup(directory, randomUUID());
  const owner = ownership.listener;
  let child: ChildProcess | undefined;
  let launchFailed = false;
  const attemptId = ownership.attemptId;
  const started = Date.now();
  const selected = await engines.selection();
  const handoff = Boolean(unfinished.length || selected?.current || (await new RuntimeReleases(directory).selection())?.current);
  // Recovery can migrate the candidate, reverse it, then confirm the previous schema.
  const schemaHandoff = unfinished.some(value => value.migration) || Boolean(selected?.current && selected.migration);
  let deadline = started + (schemaHandoff ? serverStartupPolicy.schemaHandoffTimeoutMs : handoff ? serverStartupPolicy.handoffTimeoutMs : serverStartupPolicy.initializationTimeoutMs);
  let protectionStarted: number | undefined, protectionFinished = false;
  let retentionWarned = false;
  const retain = async (operation: () => Promise<void>) => {
    try { await operation(); }
    catch {
      if (!retentionWarned) console.warn('Ada Server startup diagnostics could not be retained. Readiness will still be verified.');
      retentionWarned = true;
    }
  };
  try {
    if (owner && !await coordinatorPresent(directory)) {
      await allowed(directory);
      const now = new Date().toISOString();
      await retain(() => saveStartupStatus(directory, { version: 1, attemptId, launcherPid: process.pid, phase: 'launching', startedAt: now, updatedAt: now }));
      child = spawn(nodePath, [entryPath, directory, '--ada-startup-attempt', attemptId], { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => { launchFailed = true; });
      child.unref();
    }
    while (Date.now() < deadline) {
      await allowed(directory);
      let connection: Connection | undefined;
      try { connection = await connect(); } catch { /* A descriptor is ready only after authenticated health succeeds. */ }
      if (connection) {
        if (owner && child) await retain(() => updateStartupStatus(directory, attemptId, { phase: 'ready' }));
        return connection;
      }
      const retained = await readStartupStatus(directory);
      const status = retained?.attemptId === attemptId ? retained : undefined;
      const protecting = status?.phase === 'protecting-data';
      if (protecting && protectionStarted === undefined) {
        protectionStarted = Date.now();
        deadline += serverStartupPolicy.protectionTimeoutMs;
      } else if (!protecting && protectionStarted !== undefined && !protectionFinished) {
        deadline -= Math.max(0, serverStartupPolicy.protectionTimeoutMs - (Date.now() - protectionStarted));
        protectionFinished = true;
      }
      let failure = launchFailed ? 'launch_failed' as const : status?.phase === 'failed' ? status.failure ?? 'server_exited' : undefined;
      if (!failure && child?.exitCode !== null && child?.exitCode !== undefined && child.exitCode !== 0 && !await coordinatorPresent(directory)) failure = 'server_exited';
      if (!failure && protecting && protectionStarted !== undefined && Date.now() - protectionStarted > serverStartupPolicy.protectionTimeoutMs) failure = 'startup_timed_out';
      if (!failure && !handoff && !protecting && Date.now() - Math.max(started, Date.parse(status?.updatedAt ?? '') || started) > serverStartupPolicy.inactivityTimeoutMs) failure = 'startup_stalled';
      if (failure) {
        if (owner && child) {
          const exitCode = child.exitCode;
          await retain(() => updateStartupStatus(directory, attemptId, { phase: 'failed', failure, ...(exitCode === null ? {} : { exitCode }) }));
        }
        throw new Error(failureMessage(failure, child?.exitCode ?? status?.exitCode));
      }
      await delay(serverStartupPolicy.pollIntervalMs);
    }
    if (owner && child) await retain(() => updateStartupStatus(directory, attemptId, { phase: 'failed', failure: 'startup_timed_out' }));
    throw new Error(failureMessage('startup_timed_out'));
  } finally { if (owner) await new Promise<void>(resolve => owner.close(() => resolve())); }
}

export async function startLocalServer(directory: string, nodePath: string, entryPath: string, connect: () => Promise<Connection>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  await allowed(directory);
  const key = (await realpath(directory)).toLowerCase();
  let attempt = pending.get(key);
  if (!attempt) {
    attempt = start(directory, nodePath, entryPath, connect).finally(() => pending.delete(key));
    pending.set(key, attempt);
  }
  if (!signal) return attempt;
  return new Promise<Connection>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void attempt.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
