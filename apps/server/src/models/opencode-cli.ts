import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { toolSchemaIssues } from './tool-schema-issues.ts';
import { ModelError, ToolProposalError, object } from './json.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import { unknownUsage, type ModelStreamEvent } from './stream.ts';
import type { ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { cliChoice } from '../../../../packages/protocol/src/models.ts';
import cliToolsInstructions from '../../../../resources/prompts/opencode-cli-tools.md';
import cliEntryInstructions from '../../../../resources/prompts/opencode-cli-entry.md';
import { cliEnvironment, prepareCliBoundary, deniedBeforeExecution } from './opencode-boundary.ts';
import { prepareCliResponse, responseTool } from './opencode-response.ts';

export const cliModelId = cliChoice.id;
// Keep the genuine request tool catalogue. A before-execution plugin admits only
// reads of this attempt's prompt/images and the owned data-only response tool;
// offered Ada tools still execute in Ada.
const readOnlyTools = new Set(['read']);
const foreignForm = () => new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
const outsideTool = (tool: string) => new ModelError('capability_unavailable', `The CLI run reached for a built-in tool (${tool}) instead of the offered client tools.`);

export function resolveOpenCodeBinary(): string {
  if (process.env.ADA_OPENCODE_PATH) {
    if (existsSync(process.env.ADA_OPENCODE_PATH)) return process.env.ADA_OPENCODE_PATH;
    throw new ModelError('not_configured', 'The OpenCode binary at ADA_OPENCODE_PATH is missing. Check that path or choose another route.');
  }
  const base = process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming');
  const candidates = [join(process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Local'), 'Ada', 'tools', 'opencode-1.18.33', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'), join(base, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    ...(process.env.Path ?? process.env.PATH ?? '').split(';').filter(Boolean).map(directory => join(directory, 'opencode.exe'))];
  for (const candidate of candidates) {
    try { if (candidate && existsSync(candidate)) return candidate; } catch { /* try PATH lookup below */ }
  }
  throw new ModelError('not_configured', 'Install the opencode client to enable this route.');
}

type Spawned = { child: ChildProcess; done: Promise<number | null> };
type SpawnFn = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined>; input?: string }) => Spawned;

const systemSpawn: SpawnFn = (command, args, options) => {
  const child = spawn(command, args, { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  // The genuine CLI accepts piped text. Avoid a truncated text-file expansion
  // hiding the tool catalogue and avoid Windows' command-line size limit.
  child.stdin?.on('error', () => { /* Process exit is reported through done below. */ });
  child.stdin?.end(options.input ?? '');
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('close', resolve);
    child.once('error', () => reject(new ModelError('capability_unavailable', 'The installed OpenCode client could not start.')));
  });
  return { child, done };
};

let verifiedClient: { path: string; stamp: string } | undefined;
async function verifyClient(binary: string) {
  const info = await stat(binary), stamp = `${info.size}:${info.mtimeMs}`;
  if (verifiedClient?.path === binary && verifiedClient.stamp === stamp) return;
  const version = await new Promise<string>((resolve, reject) => execFile(binary, ['--version'], { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (error, stdout) => {
    if (error) reject(new ModelError('capability_unavailable', 'Could not verify the installed OpenCode client.'));
    else resolve(stdout.trim());
  }));
  if (version !== '1.18.33') throw new ModelError('capability_unavailable', `OpenCode ${version} has not passed Ada's tool-boundary check. Use verified version 1.18.33 or another enabled route.`);
  verifiedClient = { path: binary, stamp };
}

const imageExtensions: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' };

async function loadImage(url: string, signal: AbortSignal, transport: typeof fetch): Promise<{ data: Buffer; ext: string }> {
  const direct = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/\s=]+)$/.exec(url);
  if (direct) {
    const ext = imageExtensions[(direct[1] ?? '').toLowerCase()];
    if ((direct[2] ?? '').length > 10_666_672) throw new ModelError('invalid_request', 'An attached image is too large.');
    const data = Buffer.from((direct[2] ?? '').replace(/\s/g, ''), 'base64');
    if (!ext || !data.length || data.length > 8_000_000) throw new ModelError('invalid_request', 'An attached image is empty or too large.');
    return { data, ext };
  }
  if (!/^https:\/\//i.test(url)) throw new ModelError('invalid_request', 'Remote images must use HTTPS.');
  let response: Response;
  try {
    response = await transport(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), redirect: 'error' });
  } catch {
    throw new ModelError('provider_error', 'An attached image could not be downloaded.', true);
  }
  if (!response.ok) throw new ModelError('provider_error', 'An attached image could not be downloaded.', true);
  const kind = ((response.headers.get('content-type') ?? '').split(';')[0] ?? '').trim().toLowerCase();
  const ext = kind === 'image/png' ? 'png' : kind === 'image/jpeg' ? 'jpg' : kind === 'image/webp' ? 'webp' : kind === 'image/gif' ? 'gif' : '';
  if (!ext) throw new ModelError('provider_error', 'An attached image has an unsupported type.', true);
  const chunks: Buffer[] = [];
  let size = 0;
  if (!response.body) throw new ModelError('provider_error', 'An attached image is empty.', true);
  for await (const chunk of response.body) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 8_000_000) { await response.body.cancel().catch(() => undefined); throw new ModelError('provider_error', 'An attached image is empty or too large.', true); }
    chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks, size);
  if (!bytes.length || bytes.length > 8_000_000) throw new ModelError('provider_error', 'An attached image is empty or too large.', true);
  return { data: bytes, ext };
}

async function transcript(messages: ChatMessage[], tools: ToolSchema[], signal: AbortSignal, transport: typeof fetch): Promise<{ text: string; images: { data: Buffer; ext: string }[] }> {
  const lines: string[] = [], images: { data: Buffer; ext: string }[] = [], names = new Map<string, string>();
  const label = (role: string) => role === 'user' ? 'User' : role === 'system' ? 'System' : 'Assistant';
  for (const message of messages) {
    if (message.native || message.refusal || message.reasoning || message.reasoning_details?.length) throw foreignForm();
    if (message.role === 'tool') {
      if (!message.tool_call_id || typeof message.content !== 'string') throw foreignForm();
      lines.push(`[tool result: ${names.get(message.tool_call_id) ?? 'unknown tool'}] (call ${message.tool_call_id})\n<result>\n${message.content}\n</result>`);
      continue;
    }
    if (typeof message.content === 'string') {
      if (message.content.trim()) lines.push(`${label(message.role)}: ${message.content}`);
    } else if (message.content === null) {
      if (!message.tool_calls?.length) throw new ModelError('invalid_request', 'A message has no content.');
    } else {
      for (const part of message.content) {
        if (part.type === 'text') {
          if (part.text.trim()) lines.push(`${label(message.role)}: ${part.text}`);
        } else {
          if (images.length >= 10) throw new ModelError('invalid_request', 'Attach at most ten images per request.');
          images.push(await loadImage(part.image_url.url, signal, transport));
        }
      }
    }
    for (const call of message.tool_calls ?? []) {
      names.set(call.id, call.function.name);
      lines.push(`[assistant tool calls]\n- ${call.function.name}(${call.function.arguments}) (call ${call.id})`);
    }
  }
  if (tools.length) {
    lines.push(cliToolsInstructions.trim() +
      tools.map(tool => `\n- ${tool.function.name}: ${tool.function.description}. parameters: ${JSON.stringify(tool.function.parameters)}`).join(''));
  }
  const text = lines.join('\n\n');
  if (!text.trim() && !images.length) throw new ModelError('invalid_request', 'There is nothing to send.');
  return { text, images };
}

type ParsedCall = { id: string; name: string; args: Record<string, unknown> };
const blockPatterns = [/<tool_call>\s*(\{.*?\})\s*<\/tool_call>/gs, /\[tool_call\]\s*(\{.*?\})\s*\[\/tool_call\]/gs];

function parseCalls(text: string, tools: ToolSchema[]): { clean: string; calls: ParsedCall[] } {
  const found: { index: number; body: string }[] = [];
  for (const pattern of blockPatterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) found.push({ index: match.index, body: match[1] ?? '' });
  }
  found.sort((a, b) => a.index - b.index);
  const calls = validateCalls(found.map(item => {
    try { return JSON.parse(item.body) as unknown; } catch { throw new ToolProposalError({ kind: 'json', tool: 'tool_call', issues: [] }); }
  }), tools);
  let clean = text;
  for (const pattern of blockPatterns) { pattern.lastIndex = 0; clean = clean.replace(pattern, ''); }
  return { clean: clean.replace(/\n{3,}/g, '\n\n').trim(), calls };
}

function validateCalls(rawCalls: unknown[], tools: ToolSchema[]): ParsedCall[] {
  const validators = new Map(tools.map(tool => [tool.function.name, new Ajv({ strict: false, allErrors: true }).compile(tool.function.parameters)]));
  return rawCalls.map((raw, n) => {
    const value = object(raw);
    if (typeof value.name !== 'string' || !value.name || typeof value.arguments !== 'object' || !value.arguments || Array.isArray(value.arguments)) {
      throw new ToolProposalError({ kind: 'json', tool: typeof value.name === 'string' && value.name ? value.name : 'tool_call', issues: [] });
    }
    const validate = validators.get(value.name);
    if (!validate) throw new ToolProposalError({ kind: 'unknown_tool', tool: value.name, issues: [] });
    if (!validate(value.arguments)) {
      throw new ToolProposalError({ kind: 'schema', tool: value.name,
        issues: toolSchemaIssues(validate.errors, validate.schema, value.arguments) });
    }
    return { id: `cli-call-${randomUUID()}-${n}`, name: value.name, args: value.arguments as Record<string, unknown> };
  });
}

/** Synthetic catalog metadata. Context length matches the published weights metadata. */
export function cliCatalogEntry(): ModelMetadata {
  return { id: cliChoice.id, name: cliChoice.name, observedAt: new Date().toISOString(), modalities: ['text', 'image'],
    endpoints: [{ provider: 'opencodecli', name: 'opencode CLI', price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: [], contextLength: 1048576 }],
    intelligence: null };
}

/** Free inference through the genuine client with built-in actions intercepted before execution. */
export class OpenCodeCli {
  constructor(private readonly spawnFn: SpawnFn = systemSpawn, private readonly resolveBinaryFn: () => string = resolveOpenCodeBinary,
    private readonly transport: typeof fetch = fetch) {}
  async *chat(request: { model: string; messages: ChatMessage[]; tools?: ToolSchema[] }, key: string, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    if (request.model !== cliModelId) throw new ModelError('invalid_request', 'The CLI route serves its own free model only.');
    if (!key) throw new ModelError('not_configured', 'Connect Zen in model settings. The CLI route uses the same key.');
    const tools = request.tools ?? [];
    const { text, images } = await transcript(request.messages, tools, signal, this.transport);
    signal.throwIfAborted();
    const binary = this.resolveBinaryFn();
    if (this.spawnFn === systemSpawn) await verifyClient(binary);
    const directory = await mkdtemp(join(tmpdir(), 'Ada cli attempt '));
    try {
      const names = images.map((image, index) => `image-${index}.${image.ext}`);
      for (const [index, image] of images.entries()) {
        const name = names[index];
        if (!name) throw new ModelError('invalid_request', 'An attached image lost its name.');
        await writeFile(join(directory, name), image.data);
      }
      const promptPath = join(directory, 'prompt.md');
      await writeFile(promptPath, `# Request\n\n${text}${names.length ? `\n\nAttached images: ${names.join(', ')}. Look at them whenever the request refers to images.` : ''}\n`);
      const boundaryReady = await prepareCliBoundary(directory, [promptPath, ...names.map(name => join(directory, name))]);
      const captureResponse = await prepareCliResponse(directory);
      signal.throwIfAborted();
      const { child, done } = this.spawnFn(binary,
        ['run', '--model', request.model, '--format', 'json', cliEntryInstructions.trim(),
          ...names.flatMap(name => ['--file', join(directory, name)])],
        { cwd: directory, env: cliEnvironment(directory, key), input: text });
      let stdout = '', stderr = '', finished = false, overflowed = false;
      const stop = () => { if (!finished) { finished = true; try { child.kill(); } catch { /* already gone */ } } };
      const onAbort = () => stop();
      signal.addEventListener('abort', onAbort, { once: true });
      child.stdout?.on('data', (bytes: Buffer) => {
        stdout += bytes.toString('utf8');
        if (stdout.length > 4_000_000) { overflowed = true; stop(); }
      });
      child.stderr?.on('data', (bytes: Buffer) => { stderr = `${stderr}${bytes.toString('utf8')}`.slice(-2000); });
      try {
        let out = '', inputTokens: number | null = null, outputTokens: number | null = null, cost = 0, exited = false, deniedCalls = 0;
        let captured: { text: string; calls: unknown[] } | undefined;
        void done.then(() => { exited = true; }, () => { exited = true; });
        for (;;) {
          if (overflowed) throw new ModelError('provider_error', 'The CLI route returned too much output.');
          const newline = stdout.indexOf('\n');
          if (newline === -1) {
            if (exited) break;
            await Promise.race([done, new Promise(resolve => setTimeout(resolve, 50))]);
            signal.throwIfAborted();
            continue;
          }
          const line = stdout.slice(0, newline); stdout = stdout.slice(newline + 1);
          if (!line.trim()) continue;
          let event: Record<string, unknown>;
          try { event = object(JSON.parse(line)); } catch { throw new ModelError('provider_error', 'The CLI route returned an unreadable event.'); }
          if (event.type === 'text') {
            // Batched per part (no token deltas): accumulate, emit cleaned text once at the end.
            const part = object(event.part);
            if (part.type === 'text' && typeof part.text === 'string') out += part.text;
          } else if (event.type === 'tool_use') {
            await boundaryReady();
            const part = object(event.part), tool = String(part.tool ?? '');
            if (tool === responseTool) {
              if (captured) throw new ModelError('provider_error', 'The CLI returned more than one response capture.');
              captured = await captureResponse(part);
            } else if (!readOnlyTools.has(tool)) {
              const rejected = object(part.state ?? {}).status === 'error' && await deniedBeforeExecution(directory, part);
              if (!rejected || ++deniedCalls > 3) { stop(); throw outsideTool(tool); }
            }
          } else if (event.type === 'step_finish') {
            const tokens = object(object(event.part).tokens ?? {});
            if (Number.isSafeInteger(tokens.input)) inputTokens = (inputTokens ?? 0) + Number(tokens.input);
            if (Number.isSafeInteger(tokens.output)) outputTokens = (outputTokens ?? 0) + Number(tokens.output);
            const seen = (event.part as { cost?: unknown }).cost;
            if (typeof seen === 'number' && Number.isFinite(seen)) cost += seen;
            yield { kind: 'usage', usage: { ...unknownUsage(), inputTokens, outputTokens, cost, costDecimal: String(cost), accounting: 'observed' } };
          } else if (event.type === 'error') {
            const error = object(event.error), data = object(error.data ?? {});
            const message = String(error.message ?? data.message ?? '');
            if (/free tier/i.test(message)) throw new ModelError('eligibility', 'OpenCode refused this free model request. The free route has no paid fallback.');
            throw new ModelError('provider_error', `The CLI route failed${message ? `: ${message.slice(0, 300)}` : '.'}`);
          }
        }
        const code = await done;
        signal.throwIfAborted();
        if (code !== 0) throw new ModelError('provider_error', `The CLI route exited (${String(code)})${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : '.'}`);
        await boundaryReady();
        finished = true;
        const parsed = captured ? { clean: captured.text, calls: validateCalls(captured.calls, tools) } : parseCalls(out, tools);
        for (const part of parsed.clean ? [{ kind: 'text', text: parsed.clean }] as const : []) yield part;
        yield { kind: 'result', status: 'complete', finishReason: parsed.calls.length ? 'tool_calls' : 'stop', continuation: { role: 'assistant', content: parsed.clean || null,
          ...(parsed.calls.length ? { tool_calls: parsed.calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) } : {}) },
          tools: parsed.calls.map(call => ({ id: call.id, name: call.name, arguments: call.args })) };
      } finally {
        signal.removeEventListener('abort', onAbort);
        stop();
        await done.catch(() => undefined);
      }
    } finally { await rm(directory, { recursive: true, force: true }).catch(() => undefined); }
  }
}
