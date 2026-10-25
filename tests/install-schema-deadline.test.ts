import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareInstallJournal, prepareInstallMigration } from '../apps/desktop/src/setup/install-recovery.ts';
import { WindowsProcess, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { schemaMigrationIdentity, parseSchemaMigration } from '../apps/server/src/self-change/schema-contract.ts';

test('Setup lets a valid four-minute schema evaluation finish before changing the installation', async context => {
  const root = await mkdtemp(join(tmpdir(), 'Ada schema deadline '));
  try {
    const data = join(root, 'home'), higher = join(root, 'higher'), lower = join(root, 'lower');
    await mkdir(join(higher, 'resources/server'), { recursive: true });
    const plan = parseSchemaMigration({ version: 1, from: 23, to: 24, forward: ['CREATE TABLE added(value TEXT)'], reverse: ['DROP TABLE added'] });
    await writeFile(join(higher, 'resources/server/schema-change.json'), JSON.stringify(plan));
    const components = { client: true, server: true };
    const journal = await prepareInstallJournal(data, { source: higher, target: join(data, 'app'), staging: join(data, 'app.setup-fixture'), previous: true, updates: components, components,
      installation: { version: 1, components, startup: { clientAtLogin: false, serverAtLogin: false } }, wasRunning: false });
    const elapsed = 240_000;
    const clock = context.mock.method(AbortSignal, 'timeout', (milliseconds: number) => milliseconds < elapsed ? AbortSignal.abort(new DOMException('Timed out', 'TimeoutError')) : new AbortController().signal);
    context.mock.method(WindowsProcess.prototype, 'run', async (_request: unknown, signal: AbortSignal): Promise<ProcessOutcome> => {
      const stdout = JSON.stringify({ migration: schemaMigrationIdentity(plan), direction: 'forward', fromSchema: 'a'.repeat(64), toSchema: 'b'.repeat(64) });
      return { outcome: signal.aborted ? 'cancelled' : 'exited', started: true, released: true, exitCode: signal.aborted ? null : 0, stdout: signal.aborted ? '' : stdout, stderr: '', outputBytes: stdout.length, truncated: false };
    });
    await prepareInstallMigration(data, journal, lower, higher, 'forward');
    assert.equal(journal.migration?.migration, schemaMigrationIdentity(plan));
    assert.equal(journal.phase, 'prepared');
    clock.mock.mockImplementation(() => AbortSignal.abort(new DOMException('Timed out', 'TimeoutError')));
    await assert.rejects(prepareInstallMigration(data, journal, lower, higher, 'forward'), /Database migration validation exceeded its time limit/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
