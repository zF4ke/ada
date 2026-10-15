import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { MediaConfiguration, mediaEndpoint } from '../apps/server/src/media/configuration.ts';
import { MediaService } from '../apps/server/src/media/service.ts';
import { completeWav, pngMetadata, uploadType, wavMetadata } from '../apps/server/src/media/formats.ts';
import { mediaRequest } from '../apps/server/src/media/http.ts';
import { mediaSettingsRoute } from '../apps/server/src/media/routes.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import type { MediaSettings } from '../packages/protocol/src/media.ts';

const key = 'fixture-media-secret/+123';
const protection = async (_operation: 'protect' | 'unprotect', value: Buffer) => Buffer.from(value).reverse();
const selected = (endpoint: string): MediaSettings => ({ enabled: true, endpoint, imageModel: 'fixture-image', transcriptionModel: 'fixture-transcribe', speechModel: 'fixture-speech', voice: 'fixture-voice' });
function png() {
  const chunk = (type: string, data: Buffer) => {
    const result = Buffer.alloc(data.length + 12); result.writeUInt32BE(data.length); result.write(type, 4); data.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)), result.length - 4); return result;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from([0, 45, 180, 155, 255]))), chunk('IEND', Buffer.alloc(0))]);
}
function wav() {
  const result = Buffer.alloc(140); result.write('RIFF'); result.writeUInt32LE(result.length - 8, 4); result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16); result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22); result.writeUInt32LE(24_000, 24); result.writeUInt32LE(48_000, 28);
  result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34); result.write('data', 36); result.writeUInt32LE(result.length - 44, 40); return result;
}
type Request = { path: string; headers: IncomingMessage['headers']; bytes: Buffer };
async function fixture(handler: (request: Request, response: ServerResponse) => void | Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'Ada media ')), requests: Request[] = [];
  const server = createServer((request, response) => { void (async () => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const observed = { path: request.url!, headers: request.headers, bytes: Buffer.concat(chunks) }; requests.push(observed);
    await handler(observed, response);
  })().catch(error => { response.writeHead(500, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: { message: String(error) } })); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}/v1`, configuration = new MediaConfiguration(root, {}, protection);
  await configuration.save({ settings: selected(endpoint), apiKey: key });
  const files = new WorkspaceFiles(join(root, 'workspace')); await files.initialize();
  const service = new MediaService(configuration), control = { signal: new AbortController().signal, authorize: async () => true };
  return { root, endpoint, requests, configuration, files, service, control,
    close: async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); await rm(root, { recursive: true, force: true }); } };
}
function json(response: ServerResponse, value: unknown, status = 200) { response.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'fixture-request' }); response.end(JSON.stringify(value)); }
async function form(request: Request) {
  return new globalThis.Request('http://fixture.invalid', { method: 'POST', headers: { 'content-type': String(request.headers['content-type']) }, body: new Uint8Array(request.bytes) }).formData();
}

test('media protocols send selected models, multipart verified inputs and publish inspectable references', async () => {
  const image = png(), audio = wav(), seen: Record<string, unknown>[] = [];
  const f = await fixture(async (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    if (request.path === '/v1/images/generations') { seen.push(JSON.parse(request.bytes.toString())); json(response, { data: [{ b64_json: image.toString('base64') }], usage: { input_tokens: 7, output_tokens: 2, secret: key } }); }
    else if (request.path === '/v1/images/edits') {
      const body = await form(request); assert.equal(body.get('model'), 'fixture-image'); assert.equal(body.get('prompt'), 'Retain this pixel');
      const images = body.getAll('image[]'); assert.equal(images.length, 1); const upload = images[0]; assert.ok(upload instanceof File); assert.equal(upload.type, 'image/png'); assert.deepEqual(Buffer.from(await upload.arrayBuffer()), image);
      json(response, { data: [{ b64_json: image.toString('base64') }] });
    } else if (request.path === '/v1/audio/transcriptions') {
      const body = await form(request); assert.equal(body.get('model'), 'fixture-transcribe'); assert.equal(body.get('response_format'), 'json'); const upload = body.get('file'); assert.ok(upload instanceof File); assert.equal(upload.type, 'audio/wav'); assert.deepEqual(Buffer.from(await upload.arrayBuffer()), audio);
      json(response, { text: 'A short transcript.\nSecond line.', usage: { seconds: 0.002 } });
    } else { assert.equal(request.path, '/v1/audio/speech'); seen.push(JSON.parse(request.bytes.toString())); response.writeHead(200, { 'content-type': 'audio/wav' }); response.end(audio); }
  });
  try {
    const progress: string[] = [], control = { ...f.control, progress: (value: { phase: string }) => { progress.push(value.phase); } };
    const generated = await f.service.execute(f.files, 'image_generate', { prompt: 'A single aqua pixel', output: 'art/image.png', background: 'transparent' }, control);
    assert.equal(generated.outcome, 'succeeded'); assert.equal(generated.released, true);
    assert.deepEqual(generated.value && 'usage' in generated.value ? generated.value.usage : undefined, { input_tokens: 7, output_tokens: 2 });
    assert.deepEqual(seen[0], { model: 'fixture-image', prompt: 'A single aqua pixel', n: 1, output_format: 'png', background: 'transparent' });
    assert.deepEqual(progress.filter(phase => phase !== 'receiving'), ['submitting', 'verifying', 'saved']);
    const imageRef = await f.files.inspect('art/image.png'); assert.equal(await f.files.verify(imageRef), true);
    assert.ok('files' in generated.value); assert.deepEqual(generated.value.files, [imageRef]); assert.equal(generated.value.goalVerified, false);
    const edited = await f.service.execute(f.files, 'image_edit', { images: [imageRef], prompt: 'Retain this pixel', output: 'art/edit.png' }, f.control); assert.equal(edited.outcome, 'succeeded');
    await f.files.createBinary('input.wav', audio, f.control.signal); const audioRef = await f.files.inspect('input.wav');
    const transcript = await f.service.execute(f.files, 'transcribe_audio', { file: audioRef, output: 'voice/transcript.txt' }, f.control); assert.equal(transcript.outcome, 'succeeded');
    assert.equal((await f.files.read('voice/transcript.txt')).text, 'A short transcript.\nSecond line.');
    const speech = await f.service.execute(f.files, 'synthesize_speech', { text: 'Hello there.', output: 'voice/speech.wav' }, f.control); assert.equal(speech.outcome, 'succeeded');
    assert.deepEqual(seen[1], { model: 'fixture-speech', input: 'Hello there.', voice: 'fixture-voice', response_format: 'wav' });
    assert.deepEqual(await readFile(join(f.files.root, 'voice/speech.wav')), audio);
    assert.equal(f.requests.length, 4);
    assert.ok(!JSON.stringify(generated).includes(key));
  } finally { await f.close(); }
});

test('media configuration is explicit, endpoint-bound and secret-free without live probes', async () => {
  const f = await fixture(() => { assert.fail('Configuration must not contact a provider.'); });
  try {
    const state = await f.configuration.state(); assert.equal(state.availability, 'configured'); assert.equal(state.qualification, 'not-live-tested'); assert.ok(!JSON.stringify(state).includes(key));
    assert.ok(!(await readFile(join(f.root, 'media.credentials.dpapi'))).includes(Buffer.from(key))); assert.ok(!(await readFile(join(f.root, 'media.json'))).includes(Buffer.from(key)));
    await assert.rejects(f.configuration.save({ settings: selected('https://other.invalid/v1') }), /key again/);
    await f.configuration.save({ settings: { ...state.settings, imageModel: '', voice: '' } });
    const reduced = await f.configuration.state(); assert.equal(reduced.capabilities.imageGeneration, false); assert.equal(reduced.capabilities.speech, false); assert.equal(reduced.capabilities.transcription, true);
    await assert.rejects(f.configuration.connection('imageGeneration'), /Configure/);
    for (const invalid of ['https://name:password@example.com/v1', 'https://example.com/v1?api_key=hidden', 'https://example.com/v1#key', 'http://remote.example/v1']) assert.throws(() => mediaEndpoint(invalid), /HTTPS/);
    assert.equal(mediaEndpoint('http://localhost:1234/v1/'), 'http://localhost:1234/v1');
    const route = await mediaSettingsRoute(f.configuration, 'GET', new URL(`${f.endpoint.replace('/v1', '')}/v1/media`), async () => { throw new Error('GET should not read input'); }); assert.equal(route?.status, 200);
    assert.equal(f.requests.length, 0);
    const env = new MediaConfiguration(join(f.root, 'environment'), { ADA_MEDIA_API_KEY: 'bad key' }, protection); assert.match((await env.state()).error ?? '', /invalid/);
    await writeFile(join(f.root, 'media.json'), JSON.stringify(selected('https://other.invalid/v1'))); assert.match((await f.configuration.state()).error ?? '', /endpoint/);
  } finally { await f.close(); }
});

test('media uses existing Windows credential protection and reopens only for its saved endpoint', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada media DPAPI '));
  try {
    const configuration = new MediaConfiguration(root, {}), settings = selected('https://fixture.invalid/v1');
    await configuration.save({ settings, apiKey: key });
    const reopened = new MediaConfiguration(root, {}); assert.equal((await reopened.connection('speech')).key, key);
    const encrypted = await readFile(join(root, 'media.credentials.dpapi')); assert.ok(!encrypted.includes(Buffer.from(key))); assert.throws(() => JSON.parse(encrypted.toString('utf8')));
    await writeFile(join(root, 'media.json'), JSON.stringify({ ...settings, endpoint: 'https://other.invalid/v1' }));
    await assert.rejects(reopened.connection('speech'), /endpoint/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('media refuses stale references, wrong media type and revoked authority before dispatch', async () => {
  const f = await fixture(() => { assert.fail('Invalid inputs must not contact the provider.'); });
  try {
    await f.files.createBinary('input.png', png(), f.control.signal); const image = await f.files.inspect('input.png');
    await assert.rejects(f.service.execute(f.files, 'transcribe_audio', { file: image, output: 'audio.txt' }, f.control), /audio/);
    await writeFile(join(f.files.root, 'input.png'), Buffer.from('changed'));
    await assert.rejects(f.service.execute(f.files, 'image_edit', { images: [image], prompt: 'Edit', output: 'edit.png' }, f.control), /changed/);
    await assert.rejects(f.service.execute(f.files, 'image_generate', { prompt: 'Generate', output: '../escape.png' }, f.control), /outside/);
    const stopped = await f.service.execute(f.files, 'image_generate', { prompt: 'Generate', output: 'stopped.png' }, { ...f.control, authorize: async () => false }); assert.equal(stopped.outcome, 'cancelled'); assert.equal(stopped.value && 'effectMayHaveOccurred' in stopped.value ? stopped.value.effectMayHaveOccurred : undefined, false);
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('media failures redact provider echoes and retain billing uncertainty without blocking recovery', async () => {
  const f = await fixture((_request, response) => json(response, { error: { message: `Rejected ${key} ${encodeURIComponent(key)} ${Buffer.from(key).toString('base64')}` } }, 401));
  try {
    const result = await f.service.execute(f.files, 'image_generate', { prompt: 'Generate', output: 'failed.png' }, f.control);
    assert.equal(result.outcome, 'failed'); assert.equal(result.released, true); assert.ok('code' in result.value); assert.equal(result.value.code, 'authentication'); assert.equal(result.value.providerMayHaveProcessed, true); assert.match(result.value.error, /HTTP 401/); assert.ok(!JSON.stringify(result).includes(key)); assert.ok(!JSON.stringify(result).includes(encodeURIComponent(key)));
    assert.deepEqual(await readdir(f.files.root), []);
  } finally { await f.close(); }
});

test('media validates response MIME and PNG integrity before publication and never overwrites', async () => {
  let kind = 'mime'; const image = png(), corrupt = Buffer.from(image); corrupt[45] = (corrupt[45] ?? 0) ^ 1;
  const undecodable = Buffer.from(image), dataLength = undecodable.readUInt32BE(33);
  undecodable.fill(0, 41, 41 + dataLength); undecodable.writeUInt32BE(crc32(undecodable.subarray(37, 41 + dataLength)), 41 + dataLength);
  const f = await fixture(async (_request, response) => { if (kind === 'mime') { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<html>not an image</html>'); } else { if (kind === 'raced') await writeFile(join(f.files.root, 'image.png'), 'raced owner fixture'); json(response, { data: [{ b64_json: (kind === 'corrupt' ? corrupt : kind === 'undecodable' ? undecodable : image).toString('base64') }] }); } });
  try {
    const args = { prompt: 'Generate', output: 'image.png' };
    for (kind of ['mime', 'corrupt', 'undecodable']) { const result = await f.service.execute(f.files, 'image_generate', args, f.control); assert.equal(result.outcome, 'failed'); assert.deepEqual(await readdir(f.files.root), []); }
    kind = 'valid'; await f.files.createBinary('image.png', Buffer.from('owner fixture'), f.control.signal);
    const before = f.requests.length; await assert.rejects(f.service.execute(f.files, 'image_generate', args, f.control), /already exists/); assert.equal(f.requests.length, before); assert.equal((await readFile(join(f.files.root, 'image.png'))).toString(), 'owner fixture'); assert.deepEqual(await readdir(f.files.root), ['image.png']);
    await rm(join(f.files.root, 'image.png')); kind = 'raced';
    const raced = await f.service.execute(f.files, 'image_generate', args, f.control); assert.equal(raced.outcome, 'failed'); assert.equal((await readFile(join(f.files.root, 'image.png'))).toString(), 'raced owner fixture'); assert.deepEqual(await readdir(f.files.root), ['image.png']);
  } finally { await f.close(); }
});

test('a fresh endpoint-bound credential can repair corrupt media settings', async () => {
  const f = await fixture(() => { assert.fail('Repair does not contact the provider.'); });
  try {
    await writeFile(join(f.root, 'media.json'), '{broken');
    assert.match((await f.configuration.state()).error ?? '', /Save the configuration again/);
    await assert.rejects(f.configuration.save({ settings: selected(f.endpoint) }), /could not be read/);
    const recovered = await f.configuration.save({ settings: selected(f.endpoint), apiKey: key });
    assert.equal(recovered.error, undefined); assert.equal(recovered.availability, 'configured');
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('media cancellation after dispatch closes the request and publishes no file or automatic retry', async () => {
  const abort = new AbortController(); const f = await fixture((_request, response) => { response.writeHead(200, { 'content-type': 'audio/wav' }); response.write(wav().subarray(0, 44)); abort.abort(); });
  try {
    const result = await f.service.execute(f.files, 'synthesize_speech', { text: 'Hello.', output: 'speech.wav' }, { ...f.control, signal: abort.signal });
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true); assert.ok('providerMayHaveProcessed' in result.value); assert.equal(result.value.providerMayHaveProcessed, true); assert.equal(f.requests.length, 1); assert.deepEqual(await readdir(f.files.root), []);
  } finally { await f.close(); }
});

test('settings changes from another connection wait for active media requests', async () => {
  let respond!: () => void, dispatched!: () => void;
  const started = new Promise<void>(resolve => { dispatched = resolve; });
  const f = await fixture((_request, response) => { respond = () => json(response, { data: [{ b64_json: png().toString('base64') }] }); dispatched(); });
  try {
    const request = f.service.execute(f.files, 'image_generate', { prompt: 'Generate', output: 'locked.png' }, f.control);
    await started;
    const otherConnection = new MediaConfiguration(f.root, {}, protection);
    let changed = false;
    const update = otherConnection.save({ settings: { ...selected(f.endpoint), imageModel: 'new-image-model' } }).then(() => { changed = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(changed, false);
    assert.equal((await otherConnection.state()).settings.imageModel, 'fixture-image');
    respond();
    assert.equal((await request).outcome, 'succeeded');
    await update;
    assert.equal((await f.configuration.state()).settings.imageModel, 'new-image-model');
    assert.equal(JSON.parse(f.requests[0]!.bytes.toString()).model, 'fixture-image');
  } finally { await f.close(); }
});

test('Stop cancels a queued media task without waiting for another request or settings write', async () => {
  let respond!: () => void, dispatched!: () => void;
  const started = new Promise<void>(resolve => { dispatched = resolve; });
  const f = await fixture((_request, response) => { respond = () => json(response, { data: [{ b64_json: png().toString('base64') }] }); dispatched(); });
  try {
    const first = f.service.execute(f.files, 'image_generate', { prompt: 'First', output: 'first.png' }, f.control);
    await started;
    const update = new MediaConfiguration(f.root, {}, protection).save({ settings: selected(f.endpoint) });
    await new Promise(resolve => setImmediate(resolve));
    const abort = new AbortController();
    const second = f.service.execute(f.files, 'image_generate', { prompt: 'Stopped', output: 'stopped.png' }, { ...f.control, signal: abort.signal });
    abort.abort();
    await assert.rejects(second, { name: 'AbortError' });
    assert.equal(f.requests.length, 1);
    respond(); await first; await update;
    assert.deepEqual(await readdir(f.files.root), ['first.png']);
  } finally { await f.close(); }
});

test('media rechecks task authority after the provider result before publishing', async () => {
  const f = await fixture((_request, response) => json(response, { data: [{ b64_json: png().toString('base64') }] }));
  try {
    let authorizations = 0; const result = await f.service.execute(f.files, 'image_generate', { prompt: 'Generate', output: 'revoked.png' }, { ...f.control, authorize: async () => ++authorizations === 1 });
    assert.equal(result.outcome, 'failed'); assert.ok('error' in result.value); assert.match(result.value.error, /task changed/i); assert.deepEqual(await readdir(f.files.root), []); assert.equal(f.requests.length, 1);
  } finally { await f.close(); }
});

test('media bounded downloads cancel oversized responses and normalize streaming WAV headers', async () => {
  let cancelled = false;
  const fakeFetch: typeof fetch = async () => new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(10)); }, cancel() { cancelled = true; } }), { headers: { 'content-type': 'audio/wav' } });
  await assert.rejects(mediaRequest(fakeFetch, 'https://fixture.invalid/v1', key, 'audio/speech', '{}', 12, new AbortController().signal, () => {}, 'synthesize_speech'), /budget/); assert.equal(cancelled, true);
  const stream = wav(); stream.writeUInt32LE(0xffffffff, 4); stream.writeUInt32LE(0xffffffff, 40);
  assert.deepEqual(completeWav(stream), wav()); assert.equal(wavMetadata(completeWav(stream)).durationSeconds, 0.002); assert.deepEqual(pngMetadata(png()), { width: 1, height: 1 }); assert.throws(() => uploadType('wrong.wav', png()), /WAV/);
});
