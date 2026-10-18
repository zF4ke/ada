import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { prepareMerge, sendMergeRequest } from '../apps/desktop/src/setup/merge.ts';
import { inspectSourceUpdate } from '../apps/desktop/src/setup/source-preservation.ts';

test('merge preparation retains verified incoming source and retries one exact owner request without altering the installation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada setup merge ')), source = join(root, 'installer'), data = join(root, 'owner'), commit = 'a'.repeat(40);
  try {
    const server = join(source, 'resources/server'), bundle = join(source, 'resources/development/source');
    await mkdir(server, { recursive: true }); await mkdir(join(bundle, 'checkout'), { recursive: true }); await mkdir(join(data, 'app'), { recursive: true });
    await writeFile(join(data, 'app/keep.txt'), 'existing installed source');
    await writeFile(join(server, 'runtime.json'), JSON.stringify({ build: { commit } }));
    await writeFile(join(server, 'source-integration.json'), JSON.stringify({ version: 1, buildCommit: commit, supportedCommits: [commit] }));
    const bytes = 'incoming source'; await writeFile(join(bundle, 'checkout/value.txt'), bytes);
    const manifest = JSON.stringify({ version: 1, commit, dirty: false, bytes: Buffer.byteLength(bytes), files: [{ path: 'value.txt', bytes: Buffer.byteLength(bytes), hash: createHash('sha256').update(bytes).digest('hex') }] });
    await writeFile(join(bundle, 'source.json'), manifest);
    const review = await inspectSourceUpdate(source, data);
    const first = await prepareMerge(source, data, review), second = await prepareMerge(source, data, review);
    assert.equal(first.command.commandId, second.command.commandId);
    assert.equal(await readFile(join(first.path, 'checkout/value.txt'), 'utf8'), bytes);
    assert.equal(await readFile(join(data, 'app/keep.txt'), 'utf8'), 'existing installed source');
    assert.match(first.command.content, /human review/); assert.match(first.command.content, /Do not stop, restart or replace/);
    await writeFile(join(data, 'connection.json'), JSON.stringify({ version: 1, port: 45678, token: 'b'.repeat(64), instanceId: 'fixture', pid: 1 }));
    const requests = new Set<string>();
    const fake: typeof fetch = async (url, init) => {
      if (url === 'http://127.0.0.1:45678/v1/health') return Response.json({ instanceId: 'fixture' });
      assert.equal(url, 'http://127.0.0.1:45678/v1/input');
      const command = JSON.parse(String(init?.body)); requests.add(command.commandId);
      return Response.json({ commandId: command.commandId });
    };
    await sendMergeRequest(data, first.command, fake); await sendMergeRequest(data, second.command, fake);
    assert.equal(requests.size, 1);
    await assert.rejects(() => sendMergeRequest(data, first.command, async url => url.toString().endsWith('/health') ? Response.json({ instanceId: 'fixture' }) : Response.json({ commandId: 'wrong' })), /did not confirm/);
    let contactedInput = false;
    await assert.rejects(() => sendMergeRequest(data, first.command, async url => { if (url.toString().endsWith('/input')) contactedInput = true; return Response.json({ instanceId: 'different' }); }), /did not confirm/);
    assert.equal(contactedInput, false);
    await writeFile(join(first.path, 'request.json'), JSON.stringify({ reviewed: review, command: { ...first.command, content: 'replace everything' } }));
    await assert.rejects(() => prepareMerge(source, data, review), /retained merge request changed/);
    await writeFile(join(bundle, 'checkout/value.txt'), 'tampered');
    await assert.rejects(() => prepareMerge(source, data, review), /inspection source changed/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
