import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Attachments } from '../packages/protocol/src/attachment-files.ts';
import { parseInput } from '../packages/protocol/src/index.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { attachmentContext } from '../apps/server/src/conversation/attachments.ts';
import { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada attachments '));
  try { await run(directory); }
  finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada attachments '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('attachment copies survive original removal and draft reload, then submit without clearing later attachments', () => fixture(async directory => {
  const files = new Attachments(join(directory, 'assets')), path = join(directory, 'notes.txt');
  await writeFile(path, 'Original notes');
  const first = await files.stage({ name: 'notes.txt', path });
  await rm(path);
  assert.equal((await readFile(first.path)).toString(), 'Original notes');
  const localPath = join(directory, 'input.json'), local = new LocalStateStore(localPath);
  await local.load(); await local.saveDraft('Read this'); await local.saveAttachments([first]);
  const reopened = new LocalStateStore(localPath); await reopened.load();
  assert.deepEqual(reopened.read().draftAttachments, [first]);
  const later = await files.stage({ name: 'later.png', data: png });
  await reopened.saveAttachments([first, later]);
  await reopened.submit('Read this', undefined, [first]);
  assert.deepEqual(reopened.read().draftAttachments, [later]);
  assert.deepEqual(reopened.read().outbox[0]!.command.attachments, [first]);
  await reopened.submit('', undefined, [later]);
  assert.equal(reopened.read().outbox[1]!.command.content, 'Attached: later.png');
}));

test('received attachments retain source identity, replay, asset lineage and idempotent receipts', () => fixture(async directory => {
  const file = await new Attachments(join(directory, 'assets')).stage({ name: 'image.png', data: png });
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    store.knowledge.registerAsset({ hash: file.hash, bytes: file.bytes, path: file.path });
    const command = parseInput({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'What is this?', attachments: [file] });
    const event = store.accept(command);
    assert.deepEqual(store.accept(command), event);
    assert.deepEqual(store.snapshot().messages[0], event);
    assert.deepEqual(store.events(0).find(item => item.kind === 'input.accepted'), event);
    const source = store.knowledge.input(command.commandId)!.source;
    assert.equal(source.content.kind, 'source');
    if (source.content.kind === 'source') assert.deepEqual(source.content.attachments, [file]);
    assert.ok(store.deletionPlan([source.recordId]).assetHashes.includes(file.hash), 'Deleting the source must also remove its attachment bytes.');
    assert.throws(() => store.accept({ ...command, attachments: [{ ...file, name: 'other.png' }] }), /different input/);
  } finally { store.close(); }
}));

test('real server verifies and registers attachment bytes before accepting input', () => fixture(async directory => {
  const file = await new Attachments(join(directory, 'assets')).stage({ name: 'image.png', data: png });
  const server = await startServer(directory);
  const post = (attachments: typeof file[]) => fetch(`http://127.0.0.1:${server.connection.port}/v1/input`, {
    method: 'POST', headers: { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Describe this.', attachments }),
  });
  try {
    const remoteFile = { ...file, path: 'C:\\Laptop\\attachments\\image.png' };
    const transferred = await fetch(`http://127.0.0.1:${server.connection.port}/v1/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ attachment: remoteFile, data: png.toString('base64') }) });
    assert.equal(transferred.status, 200);
    assert.deepEqual(await transferred.json(), file);
    const accepted = await post([file]); assert.equal(accepted.status, 200, await accepted.clone().text());
    assert.deepEqual((await accepted.json()).attachments, [file]);
    const invalid = await post([{ ...file, path: join(directory, 'outside') }]); assert.equal(invalid.status, 400);
  } finally { await server.close(); }
}));

test('images reach model input, text is bounded, and corrupt or unsupported files are explicit', () => fixture(async directory => {
  const storage = new Attachments(join(directory, 'assets'));
  const image = await storage.stage({ name: 'image.png', data: png });
  const text = await storage.stage({ name: 'notes.txt', data: Buffer.from('a'.repeat(40_000)) });
  const result = await attachmentContext([image, text], true);
  assert.equal(result.messages.length, 1);
  const content = result.messages[0]!.content;
  assert.ok(Array.isArray(content)); assert.equal(content[1]!.type, 'image_url');
  assert.equal(result.files[1]!.truncated, true); assert.equal((result.files[1]!.text as string).length, 32_000);
  const unsupported = await attachmentContext([image], false);
  assert.equal(unsupported.messages.length, 0); assert.equal(unsupported.files[0]!.status, 'unsupported');
  await writeFile(image.path, 'changed');
  const corrupt = await attachmentContext([image], true);
  assert.equal(corrupt.messages.length, 0); assert.equal(corrupt.files[0]!.status, 'unavailable');
}));

test('attachment bounds reject directories, oversized bytes and duplicate descriptors', () => fixture(async directory => {
  const storage = new Attachments(join(directory, 'assets'));
  await assert.rejects(storage.stage({ name: 'folder', path: directory }));
  await assert.rejects(storage.stage({ name: 'large', data: new Uint8Array(20_000_001) }), /20 MB/);
  const file = await storage.stage({ name: '../sample.txt', data: new Uint8Array([65]) });
  assert.equal(file.name, 'sample.txt');
  assert.throws(() => parseInput({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'read', attachments: [file, file] }), /Invalid attachments/);
}));

test('interpreter includes attached pixels and retains them across a connection retry', () => fixture(async directory => {
  const file = await new Attachments(join(directory, 'assets')).stage({ name: 'image.png', data: png });
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.knowledge('registerAsset', { hash: file.hash, bytes: file.bytes, path: file.path });
  const source = parseInput({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Describe this image.', attachments: [file] });
  await persistence.accept(source);
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [{ id: defaultConfiguration().selected, name: 'Fixture', observedAt: new Date().toISOString(), modalities: ['text', 'image'], endpoints: [], intelligence: null }], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw), context = JSON.parse(String(request.messages[1]!.content));
      assert.equal(context.currentSource.attachments[0].status, 'attached');
      const images = request.messages.flatMap(message => Array.isArray(message.content) ? message.content.filter(part => part.type === 'image_url') : []);
      assert.equal(images.length, 1);
      assert.equal(images[0]!.image_url.url, `data:image/png;base64,${png.toString('base64')}`);
      calls++;
      const base = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '', usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' as const } };
      if (calls === 1) {
        await rm(file.path);
        return { ...base, status: 'failed', failure: { code: 'connection_lost', retryable: true } };
      }
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Received the image.', span: { start: 0, end: source.content.length, quote: source.content } }] } };
      return { ...base, status: 'complete', tools: [tool], continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    interpreter.kick();
    const deadline = Date.now() + 5000;
    while ((await persistence.interpretation('get', source.commandId))?.status !== 'handled') {
      if (Date.now() > deadline) throw new Error('Attachment interpretation did not finish.');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(calls, 2);
  } finally { await interpreter.close(); await persistence.close(); }
}));
