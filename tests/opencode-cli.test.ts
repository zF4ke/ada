import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { OpenCodeCli } from '../apps/server/src/models/opencode-cli.ts';
import { cliChoice } from '../packages/protocol/src/models.ts';

type FakeChild = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; killCount: number; kill: () => void; args: string[] };
function fakeChild(lines: string[], exitCode: number | null = 0, stderr = '') {
  const stdout = new EventEmitter(), errors = new EventEmitter(), child = new EventEmitter() as FakeChild;
  child.stdout = stdout; child.stderr = errors; child.killCount = 0; child.args = [];
  child.kill = () => { child.killCount++; process.nextTick(() => child.emit('close', null)); };
  const linesAndClose = async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    for (const line of lines) {
      await new Promise(resolve => setTimeout(resolve, 5));
      stdout.emit('data', Buffer.from(`${line}\n`));
    }
    if (stderr) errors.emit('data', Buffer.from(stderr));
    await new Promise(resolve => setTimeout(resolve, 5));
    child.emit('close', exitCode);
  };
  void linesAndClose();
  return child;
}
function harness(lines: string[], exitCode: number | null = 0, stderr = '') {
  let seen: { command: string; args: string[]; cwd: string; key: string; image?: string } | undefined;
  const children: FakeChild[] = [];
  const spawn = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => {
    const child = fakeChild(lines, exitCode, stderr);
    child.args = args; children.push(child);
    seen = { command, args, cwd: options.cwd, key: String(options.env.OPENCODE_API_KEY ?? '') };
    try { seen.image = readFileSync(join(options.cwd, 'image-0.png')).toString('base64'); } catch { /* no image */ }
    const done = new Promise<number | null>(resolve => { child.once('close', resolve); });
    return { child: child as unknown as import('node:child_process').ChildProcess, done };
  };
  const resolveBinary = () => 'C:\\fake\\opencode.exe';
  return { spawn: spawn as never, resolveBinary, seen: () => seen, children: () => children };
}

async function collect(adapter: OpenCodeCli, messages: { role: string; content: unknown }[], tools?: { function: { name: string; parameters: object } }[]) {
  const events = [];
  for await (const event of adapter.chat({ model: cliChoice.id, messages: messages as never, ...(tools ? { tools: tools as never } : {}) }, 'fixture-key', new AbortController().signal)) events.push(event);
  return events;
}

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('CLI data-URL images attach as files alongside the prompt', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'seen' } })]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary),
    [{ role: 'user', content: [{ type: 'text', text: 'What is in the image?' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${pixel}` } }] }]);
  const files = h.seen()?.args.filter((_, index, args) => args[index - 1] === '--file') ?? [];
  assert.equal(files.length, 2);
  assert.match(files[0] ?? '', /prompt\.md$/);
  assert.match(files[1] ?? '', /image-0\.png$/);
  assert.equal(h.seen()?.image, pixel);
  assert.equal(events.filter(event => event.kind === 'text').length, 1);
});

test('CLI remote images download within limits', async () => {
  const { createServer } = await import('node:http');
  const bytes = Buffer.from(pixel, 'base64');
  const server = createServer((request, response) => {
    if (request.url === '/big.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(Buffer.alloc(9_000_000)); }
    else if (request.url === '/note.txt') { response.writeHead(200, { 'Content-Type': 'text/plain' }); response.end('nope'); }
    else if (request.url === '/pic.png') { response.writeHead(200, { 'Content-Type': 'image/png' }); response.end(bytes); }
    else { response.writeHead(404, { 'Content-Type': 'text/plain' }); response.end('missing'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'seen' } })]);
    const image = (path: string) => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: `http://127.0.0.1:${port}${path}` } }] });
    await collect(new OpenCodeCli(h.spawn, h.resolveBinary), [image('/pic.png')]);
    const files = h.seen()?.args.filter((_, index, args) => args[index - 1] === '--file') ?? [];
    assert.equal(files.length, 2);
    assert.equal(h.seen()?.image, pixel);
    const oversized = new OpenCodeCli(h.spawn, h.resolveBinary);
    await assert.rejects(collect(oversized, [image('/big.png')]), /too large/);
    await assert.rejects(collect(oversized, [image('/note.txt')]), /unsupported type/);
    await assert.rejects(collect(oversized, [image('/missing.png')]), /could not be downloaded/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('CLI refuses tool payloads and caps image counts', async () => {
  const h = harness([]);
  const adapter = new OpenCodeCli(h.spawn, h.resolveBinary);
  await assert.rejects(collect(adapter, [{ role: 'tool', content: 'result', tool_call_id: 'x' } as never]), /text and images only/);
  const many = Array.from({ length: 11 }, () => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${pixel}` } }));
  await assert.rejects(collect(adapter, [{ role: 'user', content: many }]), /at most ten images/);
  assert.equal(h.children().length, 0);
});

test('CLI text, usage and completion map to attempt events', async () => {
  const h = harness([
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'Hello ' } }),
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'there' } }),
    JSON.stringify({ type: 'step_finish', part: { tokens: { total: 20, input: 15, output: 5 }, cost: 0 } }),
  ]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]);
  assert.deepEqual(events.map(event => event.kind), ['text', 'text', 'usage', 'result']);
  const result = events.at(-1);
  assert.equal(result?.kind, 'result');
  if (result?.kind !== 'result') throw new Error('Missing CLI result.');
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.tools, []);
  assert.equal((result.continuation as { content?: string }).content, 'Hello there');
  const usage = events.find(event => event.kind === 'usage');
  assert.equal(usage?.kind, 'usage');
  if (usage?.kind !== 'usage') throw new Error('Missing CLI usage.');
  assert.deepEqual([usage.usage.inputTokens, usage.usage.outputTokens, usage.usage.cost], [15, 5, 0]);
  assert.ok(h.seen()?.args.includes('--format') && h.seen()?.args.includes('json'));
  assert.ok(h.seen()?.args.includes(cliChoice.id));
  assert.equal(h.seen()?.key, 'fixture-key');
});

test('CLI route rejects tool calls without spawning', async () => {
  const h = harness([]);
  await assert.rejects(() => collect(new OpenCodeCli(h.spawn, h.resolveBinary),
    [{ role: 'user', content: 'Hi' }],
    [{ function: { name: 'probe', parameters: { type: 'object' } } }]), /text and images only/);
  assert.equal(h.children().length, 0);
});

test('CLI tool execution inside the run stops the attempt', async () => {
  const h = harness([JSON.stringify({ type: 'tool_use', part: { type: 'tool', tool: 'bash' } })]);
  await assert.rejects(() => collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]), /text and images only/);
  assert.equal(h.children()[0]?.killCount, 1);
});

test('CLI read-only inspection does not stop the attempt', async () => {
  const h = harness([
    JSON.stringify({ type: 'tool_use', part: { type: 'tool', tool: 'read' } }),
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'done' } }),
  ]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]);
  assert.equal(events.at(-1)?.kind, 'result');
  assert.equal(h.children()[0]?.killCount, 0);
});

test('CLI free-tier refusal maps to eligibility without retrying', async () => {
  const h = harness([JSON.stringify({ type: 'error', error: { message: "OpenCode's free tier can only be used from within OpenCode" } })]);
  await assert.rejects(() => collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]),
    (error: { code?: string; retryable?: boolean }) => error.code === 'eligibility' && error.retryable === false);
});

test('CLI nonzero exit reports provider output', async () => {
  const h = harness([], 1, 'boom happened');
  await assert.rejects(() => collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]), /exited \(1\): boom happened/);
});

test('CLI route needs its model, key and binary', async () => {
  const h = harness([]);
  const chat = (adapter: OpenCodeCli, model: string, key: string) => adapter.chat({ model, messages: [{ role: 'user', content: 'Hi' } as never] }, key, new AbortController().signal);
  await assert.rejects(async () => { for await (const _ of chat(new OpenCodeCli(h.spawn, h.resolveBinary), 'other', 'k')) { /* drain */ } }, /own free model only/);
  await assert.rejects(async () => { for await (const _ of chat(new OpenCodeCli(h.spawn, h.resolveBinary), cliChoice.id, '')) { /* drain */ } }, /Connect Zen/);
  await assert.rejects(async () => { for await (const _ of chat(new OpenCodeCli(h.spawn, () => { throw new Error('no binary'); }), cliChoice.id, 'k')) { /* drain */ } }, /no binary/);
  assert.equal(h.children().length, 0);
});

test('CLI abort stops the child process', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'partial' } })], null);
  const controller = new AbortController();
  const adapter = new OpenCodeCli(h.spawn, h.resolveBinary);
  await assert.rejects(async () => {
    for await (const event of adapter.chat({ model: cliChoice.id, messages: [{ role: 'user', content: 'Hi' } as never] }, 'k', controller.signal)) {
      if (event.kind === 'text') controller.abort();
    }
  }, { name: 'AbortError' });
  assert.equal(h.children()[0]?.killCount, 1);
});
