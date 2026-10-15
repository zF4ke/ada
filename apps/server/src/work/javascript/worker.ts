import repl from 'node:repl';
import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import { inspect } from 'node:util';
import { create as createDomain } from 'node:domain';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { javascriptPolicy as policy, type JavaScriptError, type JavaScriptItem, type WorkerEvent, type WorkerRequest } from './protocol.ts';

const token = process.argv[2]!;
const sessionId = process.argv[3]!;
const workspace = process.cwd();
const sendBytes = process.stdout.write.bind(process.stdout);
const storage = new AsyncLocalStorage<string>();
let active: { id: string; bytes: number; omitted: number; images: number } | undefined;
let backgroundBytes = 0;
let backgroundOmittedBytes = 0;
const emit = (event: Omit<WorkerEvent, 'token'>) => sendBytes(`${JSON.stringify({ ...event, token })}\n`);
function output(item: JavaScriptItem) {
  const cellId = active && storage.getStore() === active.id ? active.id : null;
  if ('text' in item) {
    const bytes = Buffer.from(item.text), used = cellId ? active!.bytes : backgroundBytes;
    const keep = Math.max(0, policy.outputBytes - used);
    let text = bytes.subarray(0, keep).toString('utf8');
    // A bounded byte prefix must not invent a replacement for a split UTF-8 character.
    if (Buffer.byteLength(text) > keep) text = text.slice(0, -1);
    const kept = Buffer.byteLength(text);
    if (cellId) { active!.bytes += kept; active!.omitted += bytes.length - kept; }
    else { backgroundBytes += kept; backgroundOmittedBytes += bytes.length - kept; }
    if (!kept) return;
    item = { ...item, text };
  }
  emit({ kind: 'item', cellId, item } as Omit<WorkerEvent, 'token'>);
}
function stream(kind: 'stdout' | 'stderr') {
  return new Writable({ write(chunk, _encoding, done) { output({ kind, text: Buffer.from(chunk).toString('utf8') }); done(); } });
}
const stdout = stream('stdout'), stderr = stream('stderr');
const console = new Console({ stdout, stderr, inspectOptions: { depth: 5, maxArrayLength: 100, maxStringLength: policy.resultCharacters, customInspect: false } });
process.stdout.write = stdout.write.bind(stdout) as typeof process.stdout.write;
process.stderr.write = stderr.write.bind(stderr) as typeof process.stderr.write;

function errorValue(error: unknown): JavaScriptError {
  const value = error as { name?: unknown; message?: unknown; stack?: unknown } | null;
  return { name: typeof value?.name === 'string' ? value.name.slice(0, 256) : 'Error',
    message: typeof value?.message === 'string' ? value.message.slice(0, policy.resultCharacters) : String(error).slice(0, policy.resultCharacters),
    ...(typeof value?.stack === 'string' ? { stack: value.stack.slice(0, policy.resultCharacters) } : {}) };
}
function resultItem(value: unknown): Extract<JavaScriptItem, { kind: 'result' }> {
  let text: string | undefined, format: 'json' | 'inspect' = 'json';
  try { text = JSON.stringify(value); } catch { /* Circular and non-JSON values use Node's bounded inspector. */ }
  if (text === undefined) { format = 'inspect'; text = inspect(value, { depth: 5, maxArrayLength: 100, maxStringLength: policy.resultCharacters, customInspect: false, getters: false }); }
  return { kind: 'result', text: text.slice(0, policy.resultCharacters), format, truncated: text.length > policy.resultCharacters };
}
function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return ['image/png', 'png'];
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['image/jpeg', 'jpg'];
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return ['image/gif', 'gif'];
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return ['image/webp', 'webp'];
  throw new Error('emitImage needs PNG, JPEG, GIF or WebP image bytes.');
}
async function emitImage(input: unknown) {
  if (!active || storage.getStore() !== active.id) throw new Error('Await emitImage during an active JavaScript cell.');
  if (++active.images > policy.imagesPerCell) throw new Error(`Emit at most ${policy.imagesPerCell} images per cell.`);
  let bytes: Buffer, declared: string | undefined;
  if (typeof input === 'string') {
    const match = input.match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match || input.length > policy.imageBytes * 1.4) throw new Error('Use bounded image bytes or an image data URL.');
    declared = match[1]; bytes = Buffer.from(match[2]!, 'base64');
  } else if (input instanceof Uint8Array) bytes = Buffer.from(input);
  else {
    const value = input as { bytes?: unknown; mimeType?: unknown } | null;
    if (!(value?.bytes instanceof Uint8Array)) throw new Error('Use image bytes, {bytes, mimeType}, or an image data URL.');
    bytes = Buffer.from(value.bytes); declared = typeof value.mimeType === 'string' ? value.mimeType : undefined;
  }
  if (!bytes.length || bytes.length > policy.imageBytes) throw new Error(`Images must contain at most ${policy.imageBytes} bytes.`);
  const [mediaType, extension] = imageType(bytes);
  if (declared && declared !== mediaType) throw new Error('The declared image type does not match its bytes.');
  const directory = join(workspace, '.ada-javascript', sessionId, 'images');
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${randomUUID()}.${extension}`);
  await writeFile(path, bytes, { flag: 'wx' });
  const value: JavaScriptItem = { kind: 'image', path: relative(workspace, path).replaceAll('\\', '/'),
    bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex'), mediaType: mediaType! };
  output(value);
  return value;
}

const sink = new PassThrough();
sink.on('data', bytes => output({ kind: 'stderr', text: bytes.toString() }));
// Node's own REPL reports runtime and awaited errors through its domain rather
// than the eval callback. Supply that domain explicitly so both routes settle.
const evaluationDomain = createDomain();
const replOptions = { input: new PassThrough(), output: sink, terminal: false, prompt: '', useGlobal: false, domain: evaluationDomain };
const evaluator = repl.start(replOptions);
function complete(error: unknown, value?: unknown) {
  if (!active || storage.getStore() !== active.id) return;
  if (!error && value !== undefined) output(resultItem(value));
  emit({ kind: 'done', cellId: active.id, state: error ? 'failed' : 'completed',
    ...(error ? { error: errorValue(error) } : {}), omittedBytes: active.omitted, backgroundOmittedBytes } as Omit<WorkerEvent, 'token'>);
  backgroundBytes = 0; backgroundOmittedBytes = 0;
  active = undefined;
}
evaluationDomain.on('error', error => complete(error));
evaluator.context.console = console;
evaluator.context.require = createRequire(join(workspace, '__ada_javascript__.cjs'));
evaluator.context.nodeRepl = Object.freeze({ write: (value: unknown) => output({ kind: 'text', text: typeof value === 'string' ? value : resultItem(value).text! }), emitImage, cwd: workspace });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  let request: WorkerRequest;
  try {
    request = JSON.parse(line);
    if (!request || typeof request.cellId !== 'string' || typeof request.code !== 'string' || !request.code.length || request.code.length > policy.codeCharacters || active) throw new Error('Invalid or concurrent JavaScript cell.');
  } catch (error) { console.error(errorValue(error).message); process.exitCode = 1; input.close(); return; }
  active = { id: request.cellId, bytes: 0, omitted: 0, images: 0 };
  storage.run(request.cellId, () => {
    evaluator.eval(request.code, evaluator.context, 'ada-cell.js', complete);
  });
});
input.on('close', () => { evaluator.close(); process.exit(); });
process.on('unhandledRejection', error => console.error('Detached JavaScript promise rejected:', errorValue(error)));
emit({ kind: 'ready' });
