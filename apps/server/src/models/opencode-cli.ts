import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import { ModelError, ToolProposalError, object } from './json.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import { unknownUsage, type ModelStreamEvent } from './stream.ts';
import type { ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import { cliChoice } from '../../../../packages/protocol/src/models.ts';

export const cliModelId = cliChoice.id;
// The free tier only answers pristine official requests, so built-ins stay declared.
// Read-only inspection (image zooming, directory reads) is tolerated: it cannot
// change anything outside the scratch run. Anything else stops the attempt,
// because effects outside Ada would bypass intent admission.
const readOnlyTools = new Set(['read', 'glob', 'grep', 'list']);
const foreignForm = () => new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
const outsideTool = () => new ModelError('capability_unavailable', 'The CLI run reached for a built-in tool instead of the offered client tools.');

function resolveBinary(): string {
  const base = process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming');
  for (const candidate of [join(base, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe')]) {
    try { if (candidate && existsSync(candidate)) return candidate; } catch { /* try PATH lookup below */ }
  }
  throw new ModelError('not_configured', 'Install the opencode client to enable this route.');
}

type Spawned = { child: ChildProcess; done: Promise<number | null> };
type SpawnFn = (command: string, args: string[], options: { cwd: string; env: Record<string, string | undefined> }) => Spawned;

const systemSpawn: SpawnFn = (command, args, options) => {
  const child = spawn(command, args, { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const done = new Promise<number | null>(resolve => child.once('close', resolve));
  return { child, done };
};

const imageExtensions: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' };

async function loadImage(url: string, signal: AbortSignal): Promise<{ data: Buffer; ext: string }> {
  const direct = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/\s=]+)$/.exec(url);
  if (direct) {
    const ext = imageExtensions[(direct[1] ?? '').toLowerCase()];
    const data = Buffer.from((direct[2] ?? '').replace(/\s/g, ''), 'base64');
    if (!ext || !data.length) throw new ModelError('invalid_request', 'An attached image is empty.');
    return { data, ext };
  }
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  } catch {
    throw new ModelError('provider_error', 'An attached image could not be downloaded.', true);
  }
  if (!response.ok) throw new ModelError('provider_error', 'An attached image could not be downloaded.', true);
  const kind = ((response.headers.get('content-type') ?? '').split(';')[0] ?? '').trim().toLowerCase();
  const ext = kind === 'image/png' ? 'png' : kind === 'image/jpeg' ? 'jpg' : kind === 'image/webp' ? 'webp' : kind === 'image/gif' ? 'gif' : '';
  if (!ext) throw new ModelError('provider_error', 'An attached image has an unsupported type.', true);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 8_000_000) throw new ModelError('provider_error', 'An attached image is empty or too large.', true);
  return { data: bytes, ext };
}

async function transcript(messages: ChatMessage[], tools: ToolSchema[], signal: AbortSignal): Promise<{ text: string; images: { data: Buffer; ext: string }[] }> {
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
          images.push(await loadImage(part.image_url.url, signal));
        }
      }
    }
    for (const call of message.tool_calls ?? []) {
      names.set(call.id, call.function.name);
      lines.push(`[assistant tool calls]\n- ${call.function.name}(${call.function.arguments}) (call ${call.id})`);
    }
  }
  if (tools.length) {
    lines.push('[client tools]\nOnly these tools exist. To call one, emit exactly:\n<tool_call>\n{"name": "tool_name", "arguments": {"key": "value"}}\n</tool_call>\nRules: arguments must be a JSON object matching the schema; one block per call; surrounding text is fine; only listed tools; no fences; answer directly when no tool fits. Results return as [tool result] turns.' +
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
  const validators = new Map(tools.map(tool => [tool.function.name, new Ajv({ strict: false, allErrors: true }).compile(tool.function.parameters)]));
  const calls = found.map((item, n) => {
    let raw: unknown;
    try { raw = JSON.parse(item.body); } catch { throw new ToolProposalError({ kind: 'json', tool: 'tool_call', issues: [] }); }
    const value = object(raw);
    if (typeof value.name !== 'string' || !value.name || typeof value.arguments !== 'object' || !value.arguments || Array.isArray(value.arguments)) {
      throw new ToolProposalError({ kind: 'json', tool: typeof value.name === 'string' && value.name ? value.name : 'tool_call', issues: [] });
    }
    const validate = validators.get(value.name);
    if (!validate) throw new ToolProposalError({ kind: 'unknown_tool', tool: value.name, issues: [] });
    if (!validate(value.arguments)) {
      throw new ToolProposalError({ kind: 'schema', tool: value.name,
        issues: (validate.errors ?? []).slice(0, 16).map(error => ({ path: error.instancePath.slice(0, 512), schema: error.schemaPath.slice(0, 512), keyword: error.keyword, message: (error.message ?? 'Schema mismatch.').slice(0, 512) })) });
    }
    return { id: `cli-call-${n}`, name: value.name, args: value.arguments as Record<string, unknown> };
  });
  let clean = text;
  for (const pattern of blockPatterns) { pattern.lastIndex = 0; clean = clean.replace(pattern, ''); }
  return { clean: clean.replace(/\n{3,}/g, '\n\n').trim(), calls };
}

/** Synthetic catalog metadata. Context length matches the published weights metadata. */
export function cliCatalogEntry(): ModelMetadata {
  return { id: cliChoice.id, name: cliChoice.name, observedAt: new Date().toISOString(), modalities: ['text', 'image'],
    endpoints: [{ provider: 'opencodecli', name: 'opencode CLI', price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: [], contextLength: 1048576 }],
    intelligence: null };
}

/** Free inference through the installed genuine client. Text and images only; only read-only inspection runs inside the CLI, never Ada tools or outside effects. */
export class OpenCodeCli {
  constructor(private readonly spawnFn: SpawnFn = systemSpawn, private readonly resolveBinaryFn: () => string = resolveBinary) {}
  async *chat(request: { model: string; messages: ChatMessage[]; tools?: ToolSchema[] }, key: string, signal: AbortSignal): AsyncGenerator<ModelStreamEvent> {
    if (request.model !== cliModelId) throw new ModelError('invalid_request', 'The CLI route serves its own free model only.');
    if (!key) throw new ModelError('not_configured', 'Connect Zen in model settings. The CLI route uses the same key.');
    const tools = request.tools ?? [];
    const { text, images } = await transcript(request.messages, tools, signal);
    signal.throwIfAborted();
    const binary = this.resolveBinaryFn();
    const directory = await mkdtemp(join(tmpdir(), 'Ada cli attempt '));
    const names = images.map((image, index) => `image-${index}.${image.ext}`);
    for (const [index, image] of images.entries()) {
      const name = names[index];
      if (!name) throw new ModelError('invalid_request', 'An attached image lost its name.');
      await writeFile(join(directory, name), image.data);
    }
    const promptPath = join(directory, 'prompt.md');
    await writeFile(promptPath, `# Request\n\n${text}${names.length ? `\n\nAttached images: ${names.join(', ')}. Look at them whenever the request refers to images.` : ''}\n`);
    const { child, done } = this.spawnFn(binary,
      ['run', '--model', request.model, '--format', 'json', 'Read the attached prompt.md file and follow it exactly. Reply with the result and nothing else.',
        '--file', promptPath, ...names.flatMap(name => ['--file', join(directory, name)])],
      { cwd: directory, env: { ...process.env, OPENCODE_API_KEY: key } });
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
      let out = '', inputTokens: number | null = null, outputTokens: number | null = null, cost = 0, exited = false;
      void done.then(() => { exited = true; });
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
          const tool = String(object(event.part).tool ?? '');
          if (!readOnlyTools.has(tool)) { stop(); throw outsideTool(); }
        } else if (event.type === 'step_finish') {
          const tokens = object(object(event.part).tokens ?? {});
          if (Number.isSafeInteger(tokens.input)) inputTokens = (inputTokens ?? 0) + Number(tokens.input);
          if (Number.isSafeInteger(tokens.output)) outputTokens = (outputTokens ?? 0) + Number(tokens.output);
          const seen = (event.part as { cost?: unknown }).cost;
          if (typeof seen === 'number' && Number.isFinite(seen)) cost += seen;
          yield { kind: 'usage', usage: { ...unknownUsage(), inputTokens, outputTokens, cost, costDecimal: String(cost), accounting: 'observed' } };
        } else if (event.type === 'error') {
          const message = String(object(event.error).message ?? '');
          if (/free tier/i.test(message)) throw new ModelError('eligibility', 'Zen refused the free model: the free tier only works from inside OpenCode itself. Use the paid OpenRouter contributor route or retry through the installed client.');
          throw new ModelError('provider_error', `The CLI route failed${message ? `: ${message.slice(0, 300)}` : '.'}`);
        }
      }
      const code = await done;
      signal.throwIfAborted();
      if (code !== 0) throw new ModelError('provider_error', `The CLI route exited (${String(code)})${stderr.trim() ? `: ${stderr.trim().slice(0, 300)}` : '.'}`);
      finished = true;
      const parsed = parseCalls(out, tools);
      for (const part of parsed.clean ? [{ kind: 'text', text: parsed.clean }] as const : []) yield part;
      yield { kind: 'result', status: 'complete', finishReason: parsed.calls.length ? 'tool_calls' : 'stop', continuation: { role: 'assistant', content: out || null }, tools: parsed.calls.map(call => ({ id: call.id, name: call.name, arguments: call.args })) };
    } finally {
      signal.removeEventListener('abort', onAbort);
      stop();
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
