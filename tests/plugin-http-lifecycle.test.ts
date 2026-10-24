import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../apps/server/src/http.ts';

test('HTTP close joins an unawaited plugin bootstrap before releasing its home', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada plugin bootstrap close '));
  const server = await startServer(directory, { suspended: true, probe: true, devices: false });
  let entered!: () => void, release!: () => void, closed = false;
  const started = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
  const original = server.pluginManager.importBundled.bind(server.pluginManager);
  server.pluginManager.importBundled = async (...args) => { entered(); await gate; return original(...args); };
  try {
    const resume = server.resumeRuntime(); await started;
    const close = server.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(closed, false);
    release(); await close; await resume; assert.equal(closed, true);
  } finally { release(); if (!closed) await server.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('explicit plugin readiness and HTTP resume share one bootstrap transaction', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada plugin bootstrap once '));
  const server = await startServer(directory, { suspended: true, probe: true, devices: false });
  let bootstraps = 0;
  const original = server.pluginManager.importBundled.bind(server.pluginManager);
  server.pluginManager.importBundled = async (...args) => { bootstraps++; return original(...args); };
  try {
    await Promise.all([server.preparePluginResume(), server.preparePluginResume()]);
    await Promise.all([server.resumeRuntime(), server.resumeRuntime()]);
    assert.equal(bootstraps, 1);
  } finally { await server.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
