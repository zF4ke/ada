import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startServer } from '../apps/server/src/http.ts';
import type { PluginBinding, PluginExecution, PluginLibraryState, PluginRef, PluginSelection, PluginSubmission } from '../packages/protocol/src/plugins.ts';

test('the documented counter SDK package installs through HTTP, executes in an owned worker and preserves state across disable and restart', { skip: process.platform !== 'win32', timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada counter SDK example ')); let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    const built = await promisify(execFile)(process.execPath, [resolve('docs/examples/plugins/counter/build.mjs'), join(directory, 'counter')], { cwd: process.cwd(), windowsHide: true, timeout: 15000, maxBuffer: 16000 });
    const example = JSON.parse(built.stdout) as { path: string; reference: PluginRef };
    server = await startServer(directory, { suspended: true, probe: true, devices: false }); await server.resumeRuntime();
    const headers = () => ({ Authorization: `Bearer ${server!.connection.token}`, 'Content-Type': 'application/json', 'X-Ada-Plugin-Host': server!.connection.instanceId });
    const endpoint = () => `http://127.0.0.1:${server!.connection.port}/v1/plugins`;
    const library = async () => await (await fetch(endpoint(), { headers: headers() })).json() as PluginLibraryState;
    const post = (path: string, body: unknown) => fetch(endpoint() + path, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    const job = async (command: unknown) => {
      const response = await post('/command', command); assert.equal(response.status, 202, await response.clone().text());
      const accepted = await response.json() as PluginSubmission;
      for (let count = 0; count < 200; count++) {
        const current = await library(), operation = current.jobs?.find(job => job.id === accepted.operationId);
        if (operation?.status === 'completed') return current;
        assert.ok(!operation || ['accepted', 'running'].includes(operation.status), JSON.stringify(operation));
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.fail('The owned SDK package job did not settle before its deadline.');
    };
    let current = await job({ kind: 'install', source: { kind: 'archive', path: join(example.path, '../counter.ada-plugin') } });
    assert.ok(current.installed.some(item => item.reference.digest === example.reference.digest));
    assert.ok(!current.state.active.packages.some(item => item.package.id === example.reference.id));
    assert.ok(!(await server.plugins.catalog()).tools.some(entry => entry.binding.package.id === example.reference.id));
    const selection: PluginSelection = { package: example.reference, enabled: true, grants: ['state.read', 'state.write'], grantRevision: 1 };
    current = await job({ kind: 'select', expectedGeneration: current.state.active.generation, packages: [...current.state.active.packages, selection] });
    const binding = async (): Promise<PluginBinding> => (await server!.plugins.catalog()).views.find(entry => entry.package.id === example.reference.id)!.binding;
    const action = async (id: string, input: Record<string, unknown>, commandId = randomUUID(), expectedStateRevision?: number) => {
      const response = await post('/command', { kind: 'action', binding: await binding(), action: id, arguments: input, commandId, ...(expectedStateRevision === undefined ? {} : { expectedStateRevision }) });
      assert.equal(response.status, 200, await response.clone().text()); return await response.json() as PluginExecution;
    };
    const view = await post('/view', { binding: await binding(), viewId: 'counter' }); assert.equal(view.status, 200); const document = await view.json() as { html: string; actions: string[] }; assert.ok(document.html.includes('ada:plugin-action')); assert.deepEqual(document.actions, ['state', 'increment']);
    assert.deepEqual((await action('state', {})).value, { revision: 0, count: 0 });
    const commandId = randomUUID(), incremented = await action('increment', { expectedRevision: 0 }, commandId, 0); assert.equal(incremented.outcome, 'succeeded'); assert.deepEqual(incremented.value, { revision: 1, count: 1 });
    assert.deepEqual(await action('increment', { expectedRevision: 0 }, commandId, 0), incremented);
    assert.notEqual((await action('increment', { expectedRevision: 0 }, randomUUID(), 0)).outcome, 'succeeded'); assert.deepEqual((await action('state', {})).value, { revision: 1, count: 1 });
    const catalogTool = (await server.plugins.catalog()).tools.find(entry => entry.binding.package.id === example.reference.id)!;
    const context = { taskId: randomUUID(), attemptId: randomUUID(), signal: AbortSignal.timeout(10000), authorize: async () => true };
    const prepared = await server.plugins.prepare(catalogTool.name, {}, context); const read = await server.plugins.execute(prepared, context); assert.equal(read.outcome, 'succeeded'); assert.deepEqual(read.value, { revision: 1, count: 1 });
    assert.equal(await server.plugins.closeTask(context.taskId), true);
    const revoked = await binding(); current = await library();
    current = await job({ kind: 'select', expectedGeneration: current.state.active.generation, packages: current.state.active.packages.filter(item => item.package.id !== example.reference.id) });
    assert.equal((await post('/view', { binding: revoked, viewId: 'counter' })).status, 400);
    assert.equal((await post('/command', { kind: 'action', binding: revoked, action: 'state', arguments: {}, commandId: randomUUID() })).status, 400);
    current = await job({ kind: 'select', expectedGeneration: current.state.active.generation, packages: [...current.state.active.packages, selection] });
    assert.deepEqual((await action('state', {})).value, { revision: 1, count: 1 }); assert.deepEqual((await action('increment', { expectedRevision: 1 }, randomUUID(), 1)).value, { revision: 2, count: 2 });
    await server.close(); server = await startServer(directory, { suspended: true, probe: true, devices: false }); await server.resumeRuntime();
    assert.deepEqual((await action('state', {})).value, { revision: 2, count: 2 }); assert.equal((await library()).state.active.generation, current.state.active.generation);
  } finally { await server?.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
