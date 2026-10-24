import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { runPluginWorker } from '../apps/server/src/plugins/worker.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import type { PluginBinding, PluginManifest } from '../packages/protocol/src/plugins.ts';

if (process.argv[2] === '--plugin-worker-test') {
  void runPluginWorker(process.argv[3]!);
} else {
  test('real fixture worker exchanges broker messages, rejects expired callbacks and cancels owned handlers', async t => {
    const root = await mkdtemp(join(tmpdir(), 'ada-plugin-worker-')); t.after(() => rm(root, { recursive: true, force: true }));
    const source = Buffer.from(`
      let active = false, lateRejected = false;
      export default {
        activate(ctx) { active = true; ctx.signal.addEventListener('abort', () => { active = false; }); },
        deactivate() { active = false; },
        handlers: {
          broker: async (input, ctx) => ({ active, echoed: await ctx.broker('state.read', {slot:'value'}) }),
          late: (_input, ctx) => { setTimeout(() => ctx.broker('state.read',{slot:'late'}).catch(() => { lateRejected = true; }), 10); return null; },
          inspect: () => ({active,lateRejected}),
          fail: async (_input, ctx) => { const credential = await ctx.broker('credential.read',{slot:'account'}); throw new Error('Provider HTTP 403 for ' + credential.value.account + ': ' + credential.value.token, {cause:new Error('Exact fixture route refused access.')}); },
          longFailure: () => { throw new Error('Bounded failure ' + 'x'.repeat(5000)); },
          inputSecrets: input => { throw new Error('Public permission ' + input.access + ' and private input ' + input.token); },
          hang: (_input, ctx) => new Promise(resolve => ctx.signal.addEventListener('abort', () => resolve('stopped'), {once:true}))
        }
      };`);
    const manifest: PluginManifest = { format: 1, id: 'test.worker', version: '1.0.0', name: 'Worker fixture', description: 'No external effects', license: 'MIT', engines: { ada: '*', pluginApi: '1' }, hosts: ['server'], entries: { server: 'entry.mjs' }, dependencies: {}, conflicts: [], after: [], grants: ['state.read', 'credential.read'], credentials: [{slot:'account',secretFields:['token','access']}], files: [{ path: 'entry.mjs', bytes: source.length, sha256: digest(source) }], contributes: {actions:[{id:'inputs',handler:'inputSecrets',input:{type:'object',properties:{access:{type:'string'},token:{type:'string',writeOnly:true}}},effect:'credential',purpose:'configure',grants:[]}]} };
    await writeFile(join(root, 'entry.mjs'), source); await writeFile(join(root, 'ada-plugin.json'), canonical(manifest));
    const child = spawn(process.execPath, [__filename, '--plugin-worker-test', root], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); t.after(() => { child.kill(); });
    const messages = new Map<string, (value: Record<string, unknown>) => void>(); let brokerCalls = 0;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      const value = JSON.parse(line) as Record<string, unknown>;
      if (value.broker === true) { brokerCalls++; child.stdin.write(JSON.stringify({ protocol: 1, id: value.id, ok: true, value: { revision: 2, value: value.method === 'credential.read' ? {account:'public-fixture-account',token:'private-worker-sentinel'} : 'broker value' } }) + '\n'); }
      else messages.get(String(value.id))?.(value);
    });
    const binding: PluginBinding = { package: { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) }, generation: 1, grantRevision: 1, releaseDigest: digest('base') };
    const request = (method: string, handler?: string, input?: unknown) => {
      const id = randomUUID(); return { id, result: new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => { messages.delete(id); reject(new Error('Worker fixture timed out.')); }, 5000);
        messages.set(id, value => { clearTimeout(timer); messages.delete(id); resolve(value); });
        child.stdin.write(JSON.stringify({ protocol: 1, id, binding, method, handler, input }) + '\n');
      }) };
    };
    assert.equal((await request('activate').result).ok, true);
    assert.deepEqual((await request('invoke', 'broker').result).value, { active: true, echoed: { revision: 2, value: 'broker value' } }); assert.equal(brokerCalls, 1);
    await request('invoke', 'late').result; await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual((await request('invoke', 'inspect').result).value, { active: true, lateRejected: true }); assert.equal(brokerCalls, 1);
    const failure = await request('invoke', 'fail').result; assert.equal(failure.ok, false); assert.match(String(failure.error), /Provider HTTP 403 for public-fixture-account/); assert.match(String(failure.error), /Exact fixture route refused access/); assert.ok(!String(failure.error).includes('private-worker-sentinel'));
    const longFailure = await request('invoke', 'longFailure').result; assert.ok(String(longFailure.error).startsWith('Bounded failure')); assert.ok(String(longFailure.error).length <= 2048);
    const inputs = await request('invoke', 'inputSecrets', {access:'read-write',token:'private-input-sentinel'}).result; assert.match(String(inputs.error), /Public permission read-write/); assert.ok(!String(inputs.error).includes('private-input-sentinel'));
    const hangingId = randomUUID(); child.stdin.write(JSON.stringify({ protocol: 1, id: hangingId, binding, method: 'invoke', handler: 'hang' }) + '\n'); child.stdin.write(JSON.stringify({ protocol: 1, cancel: hangingId }) + '\n');
    assert.equal((await request('invoke', 'inspect').result).ok, true);
    assert.equal((await request('deactivate').result).ok, true); child.stdin.end();
    const code = await new Promise<number | null>(resolve => child.once('exit', resolve)); assert.equal(code, 0);
  });
}
