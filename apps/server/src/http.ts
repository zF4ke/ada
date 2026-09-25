import { createServer, type ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Persistence } from './persistence.ts';
import { CommandError, parseInput, type Connection } from '../../../packages/protocol/src/index.ts';
import { ModelService } from './models/service.ts';
import { ModelError } from './models/json.ts';
import { WorkCoordinator } from './work/coordinator.ts';
import { LocalTools } from './work/tools.ts';
import { ImageInspector } from './work/images.ts';
import type { TaskCommand } from '../../../packages/protocol/src/work.ts';
import { ConversationInterpreter } from './conversation/interpreter.ts';
import { SemanticIndex } from './knowledge/indexer.ts';
import { Checkpoints } from './checkpoints.ts';

async function readJson(request: import('node:http').IncomingMessage) {
  if (request.headers['content-type'] !== 'application/json') throw new ModelError('invalid_request', 'Expected JSON.');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 400_000) throw new ModelError('invalid_request', 'Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export async function startServer(dataDirectory: string) {
  await mkdir(dataDirectory, { recursive: true });
  const persistence = new Persistence(join(dataDirectory, 'ada.sqlite'));
  const runtime = await persistence.ready.catch(async error => { await persistence.close(); throw error; });
  const checkpoints = new Checkpoints(dataDirectory, persistence, '0.1.0');
  const models = new ModelService(persistence, dataDirectory);
  await models.initialize().catch(async error => { await persistence.close(); throw error; });
  const token = randomBytes(32).toString('hex');
  const instanceId = randomUUID();
  const changes = new EventEmitter();
  changes.setMaxListeners(0);
  const indexing = new SemanticIndex(persistence, models);
  await indexing.initialize().catch(async error => { await models.close(); await persistence.close(); throw error; });
  changes.on('commit', () => indexing.kick());
  const work = new WorkCoordinator(persistence, models, new LocalTools(dataDirectory, undefined, undefined, undefined, checkpoints), undefined, undefined, indexing, new ImageInspector(persistence, dataDirectory, models));
  work.on('change', () => changes.emit('commit'));
  await work.initialize().catch(async error => { await indexing.close(); await models.close(); await persistence.close(); throw error; });
  const interpreter = new ConversationInterpreter(persistence, models, work, indexing);
  interpreter.on('change', () => changes.emit('commit'));
  interpreter.kick();
  const streams = new Set<ServerResponse>();
  const answer = (response: ServerResponse, status: number, data: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(data));
  };
  const server = createServer(async (request, response) => {
    // Renderer content has no HTTP credential. Only the desktop main process connects.
    const provided = Buffer.from(request.headers.authorization?.replace(/^Bearer /, '') ?? '');
    const expected = Buffer.from(token);
    if (request.headers.origin || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      answer(response, 401, { error: 'unauthorized' }); return;
    }
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    try {
      if (request.method === 'GET' && url.pathname === '/v1/health') {
        answer(response, 200, { version: 1, instanceId, runtime, features: ['models', 'tasks', 'interpretation'] });
      } else if (request.method === 'GET' && url.pathname === '/v1/checkpoints') {
        answer(response, 200, await checkpoints.list());
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints') {
        const body = await readJson(request) as { id?: unknown };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.id) || Object.keys(body).some(key => key !== 'id')) throw new ModelError('invalid_request', 'Invalid checkpoint request.');
        answer(response, 200, await checkpoints.create(undefined, body.id));
      } else if (request.method === 'POST' && url.pathname === '/v1/checkpoints/pin') {
        const body = await readJson(request) as { id?: unknown; pinned?: unknown };
        if (!body || typeof body !== 'object' || typeof body.id !== 'string' || typeof body.pinned !== 'boolean' || Object.keys(body).some(key => !['id', 'pinned'].includes(key))) throw new ModelError('invalid_request', 'Invalid checkpoint pin request.');
        await checkpoints.pin(body.id, body.pinned); answer(response, 200, {});
      } else if (request.method === 'GET' && url.pathname === '/v1/tasks') {
        answer(response, 200, await work.snapshot());
      } else if (request.method === 'POST' && url.pathname === '/v1/tasks/command') {
        const command = await readJson(request) as TaskCommand;
        if (command?.kind === 'start' && !models.state().configuration.routes.some(route => route.model === command.model)) throw new ModelError('model_unavailable', 'Enable this model before starting a task.');
        answer(response, 200, await work.command(command));
      } else if (request.method === 'GET' && url.pathname === '/v1/models/costs') {
        const dayStart = url.searchParams.get('dayStart') ?? '';
        const timestamp = Date.parse(dayStart);
        if (!Number.isFinite(timestamp) || timestamp > Date.now() || timestamp < Date.now() - 48 * 60 * 60 * 1000) throw new ModelError('invalid_request', 'Invalid day boundary.');
        answer(response, 200, await persistence.costs(dayStart));
      } else if (request.method === 'GET' && url.pathname === '/v1/models') {
        answer(response, 200, models.state());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/refresh') {
        answer(response, 200, await models.refresh());
      } else if (request.method === 'POST' && url.pathname === '/v1/models/configuration') {
        answer(response, 200, await models.configure(await readJson(request)));
        interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/key') {
        answer(response, 200, await models.connect(await readJson(request)));
        interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/zen/key') {
        answer(response, 200, await models.connectZen(await readJson(request)));
        interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/zen/review-charge') {
        answer(response, 200, await models.reviewZenCharge()); interpreter.kick();
      } else if (request.method === 'POST' && url.pathname === '/v1/models/invoke') {
        answer(response, 200, await models.invoke(await readJson(request)));
      } else if (request.method === 'GET' && url.pathname === '/v1/models/attempt') {
        answer(response, 200, await models.attempt(url.searchParams.get('id') ?? '') ?? null);
      } else if (request.method === 'POST' && url.pathname === '/v1/models/cancel') {
        const id = await readJson(request);
        if (typeof id !== 'string') throw new ModelError('invalid_request', 'Invalid attempt.');
        models.cancel(id); answer(response, 200, { requested: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/conversation') {
        answer(response, 200, await persistence.snapshot());
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/input') {
        const result = await persistence.knowledge('input', url.searchParams.get('id') ?? '');
        answer(response, result ? 200 : 404, result ?? { error: 'source_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/index') {
        answer(response, 200, await indexing.status());
      } else if (request.method === 'POST' && url.pathname === '/v1/knowledge/index/retry') {
        await indexing.retry(); answer(response, 200, { requested: true });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/record') {
        const result = await persistence.knowledge('inspect', url.searchParams.get('id') ?? '', url.searchParams.get('revision') ?? undefined);
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/neighborhood') {
        const result = await persistence.knowledge('neighborhood', url.searchParams.get('id') ?? '', url.searchParams.get('revision') ?? undefined, Number(url.searchParams.get('after') ?? 0));
        answer(response, result ? 200 : 404, result ?? { error: 'knowledge_unavailable' });
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge/history') {
        answer(response, 200, await persistence.knowledge('history', url.searchParams.get('id') ?? ''));
      } else if (request.method === 'GET' && url.pathname === '/v1/knowledge') {
        answer(response, 200, await persistence.knowledge('browse', Number(url.searchParams.get('after') ?? 0)));
      } else if (request.method === 'POST' && url.pathname === '/v1/input/retry') {
        const commandId = await readJson(request);
        if (typeof commandId !== 'string') throw new CommandError('invalid_input', 'Invalid input identity.');
        await interpreter.retry(commandId); answer(response, 200, { requested: true });
      } else if (request.method === 'POST' && url.pathname === '/v1/input') {
        if (request.headers['content-type'] !== 'application/json') { answer(response, 415, { error: 'content_type' }); return; }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 400_000) { answer(response, 413, { error: 'input_too_large' }); return; }
          chunks.push(chunk);
        }
        const command = parseInput(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const receipt = await persistence.accept(command);
        changes.emit('commit');
        interpreter.kick();
        answer(response, 200, receipt);
      } else if (request.method === 'POST' && url.pathname === '/v1/events/ack') {
        const sequence = await readJson(request);
        if (typeof sequence !== 'number') throw new CommandError('invalid_input', 'Invalid event cursor.');
        await persistence.acknowledgeEvents(sequence); answer(response, 200, { acknowledged: sequence });
      } else if (request.method === 'GET' && url.pathname === '/v1/events') {
        let cursor = Number(url.searchParams.get('after') ?? 0);
        if (!Number.isSafeInteger(cursor) || cursor < 0) { answer(response, 400, { error: 'invalid_cursor' }); return; }
        const snapshot = await persistence.snapshot();
        if (cursor > snapshot.sequence) { answer(response, 409, { error: 'snapshot_required' }); return; }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' });
        response.flushHeaders();
        streams.add(response);
        let pumping = false, dirty = false, closed = false;
        const pump = async () => {
          dirty = true;
          if (pumping || closed) return;
          pumping = true;
          try {
            while (dirty && !closed) {
              dirty = false;
              const events = await persistence.events(cursor);
              for (const event of events) {
                if (closed) break;
                if (!response.write(`id: ${event.sequence}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`)) {
                  // A stalled reader reconnects and replays from committed state.
                  response.destroy(); break;
                }
                cursor = event.sequence;
              }
              if (events.length === 100) dirty = true;
            }
          } catch { response.destroy(); }
          finally { pumping = false; }
        };
        const heartbeat = setInterval(() => { if (!response.write(': alive\n\n')) response.destroy(); }, 15_000);
        changes.on('commit', pump);
        response.on('close', () => { closed = true; clearInterval(heartbeat); changes.off('commit', pump); streams.delete(response); });
        void pump();
      } else answer(response, 404, { error: 'not_found' });
    } catch (error) {
      if (error instanceof ModelError) { answer(response, 400, { error: error.code, message: error.message }); return; }
      const code = error instanceof CommandError ? error.code : error instanceof Error ? error.message : '';
      const status = code === 'conflict' || code === 'resource_conflict' ? 409 : error instanceof SyntaxError || code === 'invalid_input' ? 400 : 503;
      answer(response, status, { error: status === 503 ? 'storage_unavailable' : code || 'invalid_json' });
    }
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No local server address.');
  const connection: Connection = { version: 1, port: address.port, token, instanceId, pid: process.pid };
  return {
    connection,
    runtime,
    async close() {
      await interpreter.close();
      await work.close();
      await indexing.close();
      await models.close();
      for (const stream of streams) stream.destroy();
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
      await persistence.close();
    },
  };
}
