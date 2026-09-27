import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Discord ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const tools = new LocalTools(directory), taskId = randomUUID(), files = tools.workspace(taskId); await files.initialize();
  return { directory, persistence, tools, taskId, files, close: async () => { await tools.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Discord ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const message = (id: string, content = 'A note with "quotes", braces {} and café 日本語 😀.') => ({ id, content, timestamp: '2026-09-20T12:34:56+01:00',
  author: { id: '456', name: 'Owner', nickname: 'Display name' }, attachments: [], futureField: { preserve: ['Unknown', 'properties'] } });
const exportValue = (messages: unknown[]) => ({ guild: { id: '1' }, channel: { id: '123', name: 'notes' }, futureRootField: { keepInOriginal: true },
  messages, exportedAt: '2026-09-26T00:00:00Z', messageCount: messages.length });

test('Discord preparation streams exact exported message values and order, retains the original, and exposes missing attachment references', async () => {
  const f = await fixture();
  try {
    await mkdir(await f.files.path('exports/files'), { recursive: true });
    await writeFile(await f.files.path('exports/files/paper.pdf'), '%PDF-1.7\nFixture');
    const messages = Array.from({ length: 150 }, (_, index) => message(String(500 - index), '日本語 😀 braces {} "quotes" \\ '.repeat(50)));
    const document = exportValue([{ ...messages[0], attachments: [
      { id: '1', url: 'files/paper.pdf', fileName: 'paper.pdf', fileSizeBytes: 16 },
      { id: '2', url: 'https://example.invalid/photo.png', fileName: 'photo.png', fileSizeBytes: 10 },
      { id: '3', url: 'files/missing.png', fileName: 'missing.png', fileSizeBytes: 10 },
    ], forwardedMessage: { timestamp: '2026-09-01T00:00:00Z', content: 'Forwarded, author not provided.', attachments: [] } }, ...messages.slice(1)]);
    const originalBytes = Buffer.from('\uFEFF' + JSON.stringify(document));
    await writeFile(await f.files.path('exports/notes.json'), originalBytes);
    const args = { path: 'exports/notes.json', output: 'notes.jsonl' };
    const resources = await f.tools.prepare(f.taskId, 'prepare_discord_import', args);
    assert.deepEqual(resources.map(item => item.mode), ['read', 'write']);
    const result = await f.tools.prepareDiscord(f.persistence, f.taskId, args, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'succeeded');
    const value = result.value as { namespace: string; messages: number; attachments: number; missing: number; remote: number; original: { hash: string; bytes: number } };
    assert.equal(value.namespace, 'discord/channel/123'); assert.equal(value.messages, 150); assert.equal(value.attachments, 3); assert.equal(value.missing, 1); assert.equal(value.remote, 1);
    assert.deepEqual(await new KnowledgeAssets(f.directory, f.persistence).read(value.original.hash, value.original.bytes), originalBytes);
    const lines = (await readFile(await f.files.path('notes.jsonl'), 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line) as { id: string; text: string; author?: string; occurredAt?: string });
    const sources = lines.filter(line => /^\d+$/.test(line.id));
    assert.deepEqual(sources.map(line => JSON.parse(line.text).message), document.messages);
    assert.equal(sources[0]!.author, 'Owner'); assert.equal(sources[0]!.occurredAt, messages[0]!.timestamp);
    const references = lines.filter(line => line.id.startsWith('attachment/')).map(line => JSON.parse(line.text));
    assert.deepEqual(references.map(item => item.availability), ['local', 'remote', 'missing']);
    assert.deepEqual(references.map(item => item.retainedBytes), [true, false, false]);
    assert.equal((result.value as { retained: number }).retained, 1);
    assert.equal(references[0].extraction, 'pending');
    assert.deepEqual(await new KnowledgeAssets(f.directory, f.persistence).read(references[0].asset.hash, references[0].asset.bytes), Buffer.from('%PDF-1.7\nFixture'));
    assert.equal(references[0].workspacePath.replaceAll('\\', '/'), 'exports/files/paper.pdf');
    assert.deepEqual(JSON.parse(lines.at(-1)!.text).unknownRootFields, ['futureRootField']);
    assert.equal((await readdir(f.files.root)).some(name => name.startsWith('.ada-')), false);
    await f.persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: f.taskId, goal: 'Import the supplied Discord notes.', model: 'fixture' });
    const claim = (await f.persistence.work('claim', []))!;
    const ingest = async (path: string) => {
      const request = { path, namespace: value.namespace, format: 'jsonl' as const }, attemptId = randomUUID();
      await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: attemptId, adapter: 'import_sources', request, resources: [] }, attemptId);
      return f.tools.importSources(f.persistence, claim, attemptId, request, new AbortController().signal);
    };
    const imported = await ingest('notes.jsonl'); assert.equal(imported.progress.complete, true); assert.equal(imported.progress.ordinal, 154);
    let cursor = 0, first: { number: number; recordId: string; revisionId: string } | undefined;
    do {
      const page = await f.persistence.knowledge('browse', cursor, 100);
      first = page.records.find(record => record.content.kind === 'source' && record.content.external?.id === '500');
      cursor = page.nextCursor ?? 0;
    } while (!first && cursor);
    assert.ok(first); assert.equal(first.number, 1);
    await writeFile(await f.files.path('exports/shuffled.json'), Buffer.from(JSON.stringify({ ...document, messages: [...document.messages].reverse() })));
    await f.tools.prepareDiscord(f.persistence, f.taskId, { path: 'exports/shuffled.json', output: 'shuffled.jsonl' }, new AbortController().signal, async () => true);
    await ingest('shuffled.jsonl');
    assert.equal((await f.persistence.knowledge('inspect', first.recordId))?.revisionId, first.revisionId, 'Reordering the export does not manufacture a correction to unchanged message content');
    assert.equal((await f.persistence.snapshot()).messages.length, 0, 'Imported messages never become owner commands');
  } finally { await f.close(); }
});

test('truncated, duplicate, wrong-count and escaped attachment exports cannot publish a misleading normalized file', async () => {
  const f = await fixture();
  try {
    const valid = JSON.stringify(exportValue([message('1')]));
    for (const [index, input] of [valid.slice(0, -1), valid.replace('"messageCount":1', '"messageCount":2'), JSON.stringify(exportValue([message('1'), message('1')])), valid + ' trailing', '[]', '{}', valid.replace('"messages":', '"messages":[],"messages":'), Buffer.concat([Buffer.from('{"bad":"'), Buffer.from([255]), Buffer.from('"}')])].entries()) {
      await writeFile(await f.files.path(`bad-${index}.json`), input);
      await assert.rejects(f.tools.prepareDiscord(f.persistence, f.taskId, { path: `bad-${index}.json`, output: `bad-${index}.jsonl` }, new AbortController().signal, async () => true));
      await assert.rejects(readFile(await f.files.path(`bad-${index}.jsonl`)), { code: 'ENOENT' });
    }
    await writeFile(join(f.directory, 'private.txt'), 'This is outside the task workspace.');
    await writeFile(await f.files.path('outside.json'), JSON.stringify(exportValue([{ ...message('2'), attachments: [{ url: join(f.directory, 'private.txt'), fileName: 'private.txt' }] }])));
    const result = await f.tools.prepareDiscord(f.persistence, f.taskId, { path: 'outside.json', output: 'outside.jsonl' }, new AbortController().signal, async () => true);
    assert.equal((result.value as { missing: number }).missing, 1);
    const text = await readFile(await f.files.path('outside.jsonl'), 'utf8'); assert.ok(!text.includes('This is outside the task workspace.'));
    assert.equal((await readdir(f.files.root)).some(name => name.startsWith('.ada-')), false);
  } finally { await f.close(); }
});
