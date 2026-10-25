import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { OpenCodeCli } from '../apps/server/src/models/opencode-cli.ts';
import { cliChoice } from '../packages/protocol/src/models.ts';
import { unlinkSync } from 'node:fs';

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
  let seen: { command: string; args: string[]; cwd: string; key: string; image?: string; input?: string } | undefined;
  const children: FakeChild[] = [];
  const spawn = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined>; input?: string }) => {
    const child = fakeChild(lines, exitCode, stderr);
    child.args = args; children.push(child);
    seen = { command, args, cwd: options.cwd, key: String(options.env.OPENCODE_API_KEY ?? ''), input: options.input };
    writeFileSync(join(options.cwd, 'ada-boundary-ready.json'), JSON.stringify({ version: 1 }));
    try { seen.image = readFileSync(join(options.cwd, 'image-0.png')).toString('base64'); } catch { /* no image */ }
    const done = new Promise<number | null>(resolve => { child.once('close', resolve); });
    return { child: child as unknown as import('node:child_process').ChildProcess, done };
  };
  const resolveBinary = () => 'C:\\fake\\opencode.exe';
  return { spawn, resolveBinary, seen: () => seen, children: () => children };
}

async function collect(adapter: OpenCodeCli, messages: { role: string; content: unknown }[], tools?: { function: { name: string; description?: string; parameters: object } }[]) {
  const events = [];
  for await (const event of adapter.chat({ model: cliChoice.id, messages: messages as never, ...(tools ? { tools: tools as never } : {}) }, 'fixture-key', new AbortController().signal)) events.push(event);
  return events;
}

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function responseHarness(options: { missing?: boolean; mismatch?: boolean; duplicate?: boolean; exit?: number | null; extra?: boolean; badArgs?: boolean } = {}) {
  const args = { text: 'Captured reply', calls: JSON.stringify([{ name: 'probe', arguments: { value: options.badArgs ? 7 : 'ok' } }]) };
  const part = { tool: 'ada_response', sessionID: 'session-1', callID: 'call-1', state: { status: 'completed', input: args } };
  const line = JSON.stringify({ type: 'tool_use', part });
  const h = harness([line, ...(options.duplicate ? [line] : []), ...(options.extra ? [JSON.stringify({ type: 'tool_use', part: { tool: 'bash', state: { status: 'completed' } } })] : []),
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'Acknowledgment, not the captured reply' } })], options.exit === undefined ? 0 : options.exit);
  const spawn: typeof h.spawn = (command, argv, config) => {
    const child = h.spawn(command, argv, config);
    const capture = JSON.parse(readFileSync(join(config.cwd, '.opencode/ada-response-config.json'), 'utf8'));
    if (!options.missing) writeFileSync(capture.receipt, JSON.stringify({ version: 1, nonce: capture.nonce, sessionID: part.sessionID,
      callID: options.mismatch ? 'another-call' : part.callID, args }));
    return child;
  };
  return new OpenCodeCli(spawn, h.resolveBinary);
}
const responseTools = [{ function: { name: 'probe', description: 'Fixture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } }];
test('CLI owned native response returns validated proposals only after successful client completion', async () => {
  const events = await collect(responseHarness(), [{ role: 'user', content: 'Propose probe' }], responseTools);
  assert.deepEqual(events.filter(e => e.kind === 'text').map(e => e.text), ['Captured reply']);
  const last = events.at(-1);
  assert.equal(last?.kind, 'result');
  if (last?.kind !== 'result') throw Error('Missing result');
  assert.deepEqual(last.tools.map(t => ({ name: t.name, arguments: t.arguments })), [{ name: 'probe', arguments: { value: 'ok' } }]);
});
test('CLI native response rejects missing, mismatched and repeated receipts', async () => {
  for (const option of [{ missing: true }, { mismatch: true }, { duplicate: true }])
    await assert.rejects(collect(responseHarness(option), [{ role: 'user', content: 'Propose probe' }], responseTools), /capture|more than one/);
});
test('CLI captured proposals never survive native effects, invalid schemas or unsuccessful exits', async () => {
  for (const option of [{ extra: true }, { badArgs: true }, { exit: 1 }, { exit: null }]) {
    const events: import('../apps/server/src/models/stream.ts').ModelStreamEvent[] = [];
    await assert.rejects(async () => {
      for await (const event of responseHarness(option).chat({ model: cliChoice.id, messages: [{ role: 'user', content: 'Propose probe' }], tools: responseTools as never }, 'fixture-key', new AbortController().signal)) events.push(event);
    });
    assert.equal(events.filter(e => e.kind === 'result' || e.kind === 'text').length, 0);
  }
});

test('CLI data-URL images attach as files alongside the prompt', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'seen' } })]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary),
    [{ role: 'user', content: [{ type: 'text', text: 'What is in the image?' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${pixel}` } }] }]);
  const files = h.seen()?.args.filter((_, index, args) => args[index - 1] === '--file') ?? [];
  assert.equal(files.length, 1);
  assert.match(files[0] ?? '', /image-0\.png$/);
  assert.match(h.seen()?.input ?? '', /What is in the image/);
  assert.equal(h.seen()?.image, pixel);
  assert.equal(events.filter(event => event.kind === 'text').length, 1);
});

test('CLI remote images download within limits', async () => {
  const bytes = Buffer.from(pixel, 'base64');
  const transport = (async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname;
    if (path === '/big.png') return new Response(Buffer.alloc(9_000_000), { headers: { 'Content-Type': 'image/png' } });
    if (path === '/note.txt') return new Response('nope', { headers: { 'Content-Type': 'text/plain' } });
    if (path === '/pic.png') return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    return new Response('missing', { status: 404 });
  }) as typeof fetch;
    const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'seen' } })]);
    const image = (path: string) => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: `https://images.example${path}` } }] });
    await collect(new OpenCodeCli(h.spawn, h.resolveBinary, transport), [image('/pic.png')]);
    const files = h.seen()?.args.filter((_, index, args) => args[index - 1] === '--file') ?? [];
    assert.equal(files.length, 1);
    assert.equal(h.seen()?.image, pixel);
    const oversized = new OpenCodeCli(h.spawn, h.resolveBinary, transport);
    await assert.rejects(collect(oversized, [image('/big.png')]), /too large/);
    await assert.rejects(collect(oversized, [image('/note.txt')]), /unsupported type/);
    await assert.rejects(collect(oversized, [image('/missing.png')]), /could not be downloaded/);
    await assert.rejects(collect(oversized, [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'http://127.0.0.1/private.png' } }] }]), /must use HTTPS/);
});

test('CLI foreign forms stay rejected and image counts stay capped', async () => {
  const h = harness([]);
  const adapter = new OpenCodeCli(h.spawn, h.resolveBinary);
  await assert.rejects(collect(adapter, [{ role: 'assistant', content: 'Hi', reasoning: 'hmm' } as never]), /Rebuild context/);
  const many = Array.from({ length: 11 }, () => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${pixel}` } }));
  await assert.rejects(collect(adapter, [{ role: 'user', content: many }]), /at most ten images/);
  await assert.rejects(collect(adapter, [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${'A'.repeat(11_000_000)}` } }] }]), /too large/);
  assert.equal(h.children().length, 0);
});

test('CLI text, usage and completion map to attempt events', async () => {
  const h = harness([
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'Hello ' } }),
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'there' } }),
    JSON.stringify({ type: 'step_finish', part: { tokens: { total: 20, input: 15, output: 5 }, cost: 0 } }),
  ]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]);
  assert.deepEqual(events.map(event => event.kind), ['usage', 'text', 'result']);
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

test('CLI offered tools arrive as a prompt catalog', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'ok' } })]);
  let prompt = '';
  const inner = h.spawn;
  const capturing = ((command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => {
    const spawned = (inner as never as (...a: never[]) => { child: FakeChild; done: Promise<number | null> })(command as never, args as never, options as never);
    try { prompt = readFileSync(join(options.cwd, 'prompt.md'), 'utf8'); } catch { /* not yet written */ }
    return spawned;
  }) as never;
  await collect(new OpenCodeCli(capturing, h.resolveBinary),
    [{ role: 'user', content: 'Hi' }],
    [{ function: { name: 'probe', description: 'A probe.', parameters: { type: 'object' } } }]);
  assert.match(prompt, /\[client tools\]/);
  assert.match(prompt, /probe/);
  assert.equal(h.children().length, 1);
});

test('CLI tool execution inside the run stops the attempt', async () => {
  const h = harness([JSON.stringify({ type: 'tool_use', part: { type: 'tool', tool: 'bash' } })]);
  await assert.rejects(() => collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]), /built-in tool \(bash\) instead/);
  assert.equal(h.children()[0]?.killCount, 1);
});

test('CLI output is rejected when the before-execution hook failed to initialize', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'Unqualified output' } })]);
  const spawn = ((command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => {
    const child = h.spawn(command, args, options); unlinkSync(join(options.cwd, 'ada-boundary-ready.json')); return child;
  }) as typeof h.spawn;
  await assert.rejects(collect(new OpenCodeCli(spawn, h.resolveBinary), [{ role: 'user', content: 'Hi' }]), /boundary did not start/);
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

test('a matched before-execution denial allows the model to correct into an Ada proposal', async () => {
  const h = harness([
    JSON.stringify({ type: 'tool_use', part: { id: 'part-1', callID: 'call-1', sessionID: 'session-1', tool: 'bash', state: { status: 'error' } } }),
    JSON.stringify({ type: 'text', part: { type: 'text', text: '<tool_call>{"name":"inspect_evidence","arguments":{}}</tool_call>' } }),
  ]);
  const spawning: ConstructorParameters<typeof OpenCodeCli>[0] = (command, args, options) => {
    const result=h.spawn(command,args,options);
    writeFileSync(join(options.cwd,'ada-boundary-events.jsonl'), JSON.stringify({tool:'bash',allowed:false,callID:'call-1',sessionID:'session-1'})+'\n');
    return result;
  };
  const events=await collect(new OpenCodeCli(spawning,h.resolveBinary), [{role:'user',content:'Inspect using Ada.'}],
    [{function:{name:'inspect_evidence',parameters:{type:'object'}}}]);
  assert.equal(events.at(-1)?.kind,'result');
  assert.equal(h.children()[0]?.killCount,0);
});

test('a native error without a matching denial remains rejected', async () => {
  for (const mismatch of [{callID:'another-call',allowed:false},{callID:'call-1',allowed:true},{callID:'call-1',allowed:false,sessionID:'another-session'},{callID:'call-1',allowed:false,tool:'edit'}]) {
    const h=harness([JSON.stringify({type:'tool_use',part:{callID:'call-1',sessionID:'session-1',tool:'bash',state:{status:'error'}}})]);
    const spawning: ConstructorParameters<typeof OpenCodeCli>[0]=(command,args,options)=>{
      const result=h.spawn(command,args,options);writeFileSync(join(options.cwd,'ada-boundary-events.jsonl'),JSON.stringify({tool:'bash',sessionID:'session-1',...mismatch})+'\n');return result;
    };
    await assert.rejects(()=>collect(new OpenCodeCli(spawning,h.resolveBinary),[{role:'user',content:'Inspect.'}]), /built-in tool \(bash\)/);
  }
});

test('repeated matched native denials stop rather than keeping a correction loop alive', async () => {
  const calls=Array.from({length:4},(_,i)=>({callID:'call-'+i,sessionID:'session-1',tool:'bash',state:{status:'error'}}));
  const h=harness(calls.map(part=>JSON.stringify({type:'tool_use',part})));
  const spawning: ConstructorParameters<typeof OpenCodeCli>[0]=(command,args,options)=>{
    const result=h.spawn(command,args,options);writeFileSync(join(options.cwd,'ada-boundary-events.jsonl'),calls.map(call=>JSON.stringify({...call,allowed:false})).join('\n'));return result;
  };
  await assert.rejects(()=>collect(new OpenCodeCli(spawning,h.resolveBinary),[{role:'user',content:'Use Ada.'}]), /built-in tool \(bash\)/);
});

test('large CLI requests reach stdin with the final client catalogue intact', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'ready' } })]);
  const history = 'retained evidence '.repeat(12000);
  await collect(new OpenCodeCli(h.spawn, h.resolveBinary), [{ role: 'user', content: history }],
    [{ function: { name: 'inspect_evidence', description: 'Retrieve original evidence', parameters: { type: 'object' } } }]);
  assert.ok(h.seen()?.input?.includes(history));
  assert.match(h.seen()?.input ?? '', /inspect_evidence/);
  assert.ok(!h.seen()?.args.some(value => value.endsWith('prompt.md')));
  assert.ok(h.seen()!.args.join(' ').length < 4000);
});

test('CLI nested native API errors retain the actual free-tier refusal', async () => {
  const h = harness([JSON.stringify({ type: 'error', error: { name: 'APIError', data: {
    message: "OpenCode's free tier can only be used from within OpenCode", statusCode: 403,
  } } })]);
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

test('CLI launch failures remove the staged private transcript', async () => {
  let directory: string | undefined;
  const spawn: ConstructorParameters<typeof OpenCodeCli>[0] = (_command, _args, options) => {
    directory = options.cwd;
    assert.match(readFileSync(join(directory, 'prompt.md'), 'utf8'), /private launch failure canary/);
    throw new Error('Injected launch failure.');
  };
  try {
    await assert.rejects(collect(new OpenCodeCli(spawn, () => 'fake.exe'), [{ role: 'user', content: 'private launch failure canary' }]), /Injected launch failure/);
    assert.ok(directory);
    assert.equal(existsSync(directory), false);
  } finally {
    if (directory) {
      assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
      assert.ok(basename(directory).startsWith('Ada cli attempt '));
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('CLI abort stops the child process', async () => {
  const h = harness([
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'partial' } }),
    JSON.stringify({ type: 'text', part: { type: 'text', text: 'more' } }),
  ], null);
  const controller = new AbortController();
  const adapter = new OpenCodeCli((command, args, options) => {
    const spawned = h.spawn(command, args, options);
    queueMicrotask(() => controller.abort());
    return spawned;
  }, h.resolveBinary);
  await assert.rejects(async () => {
    for await (const _ of adapter.chat({ model: cliChoice.id, messages: [{ role: 'user', content: 'Hi' } as never] }, 'k', controller.signal)) { /* drain */ }
  }, { name: 'AbortError' });
  assert.equal(h.children()[0]?.killCount, 1);
});

test('CLI abort before preparation does not start a child process', async () => {
  const h = harness([]), controller = new AbortController();
  controller.abort();
  await assert.rejects(async () => {
    for await (const _ of new OpenCodeCli(h.spawn, h.resolveBinary).chat({ model: cliChoice.id, messages: [{ role: 'user', content: 'Hi' } as never] }, 'k', controller.signal)) { /* drain */ }
  }, { name: 'AbortError' });
  assert.equal(h.children().length, 0);
});

const adder = { function: { name: 'add', description: 'Adds two numbers.', parameters: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } } };

test('CLI tool blocks become validated Ada tool calls', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'Sum: <tool_call>\n{"name": "add", "arguments": {"a": 3, "b": 4}}\n</tool_call>\nand legacy [tool_call]{"name": "add", "arguments": {"a": 1, "b": 2}}[/tool_call] done.' } })]);
  const events = await collect(new OpenCodeCli(h.spawn, h.resolveBinary),
    [{ role: 'user', content: 'Add.' }], [adder]);
  const result = events.at(-1);
  assert.equal(result?.kind, 'result');
  if (result?.kind !== 'result') throw new Error('Missing CLI result.');
  assert.deepEqual(result.tools.map(tool => ({ name: tool.name, arguments: tool.arguments })), [
    { name: 'add', arguments: { a: 3, b: 4 } },
    { name: 'add', arguments: { a: 1, b: 2 } },
  ]);
  assert.notEqual(result.tools[0]?.id, result.tools[1]?.id);
  assert.deepEqual((result.continuation as { tool_calls?: { id: string }[] }).tool_calls?.map(call => call.id), result.tools.map(tool => tool.id));
  assert.doesNotMatch(String(result.continuation.content), /<tool_call>|\[tool_call\]/);
  const texts = events.filter(event => event.kind === 'text');
  assert.equal(texts.length, 1);
  assert.doesNotMatch((texts[0] as { text: string }).text, /tool_call/);
  assert.match((texts[0] as { text: string }).text, /Sum:/);
});
test('CLI call identity does not repeat on a later model attempt', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: '<tool_call>{"name":"add","arguments":{"a":1,"b":2}}</tool_call>' } })]);
  const adapter = new OpenCodeCli(h.spawn, h.resolveBinary);
  const first = (await collect(adapter, [{ role: 'user', content: 'Add.' }], [adder])).at(-1);
  const second = (await collect(adapter, [{ role: 'user', content: 'Add again.' }], [adder])).at(-1);
  assert.equal(first?.kind, 'result'); assert.equal(second?.kind, 'result');
  if (first?.kind !== 'result' || second?.kind !== 'result') throw new Error('Missing tool result.');
  assert.notEqual(first.tools[0]?.id, second.tools[0]?.id);
});

test('CLI tool blocks reject unknown tools and schema violations', async () => {
  const badName = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: '<tool_call>{"name": "nope", "arguments": {}}</tool_call>' } })]);
  await assert.rejects(() => collect(new OpenCodeCli(badName.spawn, badName.resolveBinary), [{ role: 'user', content: 'Hi' }], [adder]),
    (error: { code?: string }) => error.code === 'invalid_tool');
  const badArgs = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: '<tool_call>{"name": "add", "arguments": {"a": "x"}}</tool_call>' } })]);
  await assert.rejects(() => collect(new OpenCodeCli(badArgs.spawn, badArgs.resolveBinary), [{ role: 'user', content: 'Hi' }], [adder]),
    (error: { code?: string }) => error.code === 'invalid_tool');
  const badJson = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: '<tool_call>{"name": "add", "arguments": }</tool_call>' } })]);
  await assert.rejects(() => collect(new OpenCodeCli(badJson.spawn, badJson.resolveBinary), [{ role: 'user', content: 'Hi' }], [adder]),
    (error: { code?: string }) => error.code === 'invalid_tool');
});

test('CLI tool results rebuild into labeled turns', async () => {
  const h = harness([JSON.stringify({ type: 'text', part: { type: 'text', text: 'Seven.' } })]);
  let prompt = '';
  const inner = h.spawn;
  const capturing = ((command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => {
    const spawned = (inner as never as (...a: never[]) => { child: FakeChild; done: Promise<number | null> })(command as never, args as never, options as never);
    try { prompt = readFileSync(join(options.cwd, 'prompt.md'), 'utf8'); } catch { /* not yet written */ }
    return spawned;
  }) as never;
  const events = await collect(new OpenCodeCli(capturing, h.resolveBinary), [
    { role: 'assistant', content: null, tool_calls: [{ id: 'cli-call-0', type: 'function', function: { name: 'add', arguments: '{"a":3,"b":4}' } }] } as never,
    { role: 'tool', content: '7', tool_call_id: 'cli-call-0' } as never,
    { role: 'user', content: 'And?' },
  ], [adder]);
  assert.match(prompt, /\[assistant tool calls\]/);
  assert.match(prompt, /\[tool result: add\] \(call cli-call-0\)/);
  assert.match(prompt, /\[client tools\]/);
  assert.equal(events.at(-1)?.kind, 'result');
});
