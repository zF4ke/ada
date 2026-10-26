import { randomUUID, createHash } from 'node:crypto';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';

/** Representative product data, without owner records, accounts or model calls. */
export function productPreviewFixture() {
  const model = 'codex/gpt-6.1-sol', first = randomUUID(), second = randomUUID(), done = randomUUID(), running = randomUUID();
  const now = new Date().toISOString(), earlier = new Date(Date.now() - 180_000).toISOString();
  const message = (commandId, sequence, content, receivedAt) => ({ kind: 'input.accepted', commandId, sequence, content, receivedAt, handling: 'handled' });
  const messages = [message(first, 1, 'Make a release checklist and send me an image I can keep.', earlier),
    message(second, 2, 'Check the desktop update before we publish it.', now)];
  const span = message => ({ start: 0, end: message.content.length, quote: message.content });
  const base = { parentId: null, purpose: 'owner', model, revision: 1, intent: 'run', generation: null, dependencies: [], waitReason: null, createdAt: earlier, updatedAt: now };
  const tasks = [{ ...base, id: done, sourceCommandId: first, status: 'completed', activeMs: 48_000, continuation: { result: { summary: 'Release checklist', files: [] } } },
    { ...base, id: running, sourceCommandId: second, status: 'running', activeMs: 65_000, continuation: null, goal: 'Verify startup, conversation replies and file previews before publishing.' }];
  tasks[0].goal = 'Create a release checklist image.';
  tasks[1].sourceCommandId = null;
  const snapshot = { version: 1, sequence: 2, messages: messages.slice(0, 1), tasks, handling: [
    { commandId: first, revision: 2, status: 'handled', taskIds: [done], consequences: [{ kind: 'reply', text: 'Build and check the desktop first, then publish. Keep the current installer until the replacement starts cleanly.', span: span(messages[0]) }] },
  ] };
  const models = { configured: true, connections: { openrouter: false, zen: false }, liveVerified: [], embeddingMetadata: null,
    configuration: { version: 1, selected: model, routes: [{ model, providers: [], charging: 'subscription', effort: 'medium' }] },
    catalog: [{ id: model, name: 'GPT-6.1-Sol', observedAt: now, modalities: ['text', 'image'], endpoints: [], intelligence: null }] };
  let png, plugins;
  const clients = new Set();
  const thread = [
    { name: 'model', text: 'I will check the installed build, then test a reply and a delivered file.', thinking: null },
    { name: 'run_shell', text: null },
    { name: 'read_file', preview: 'apps/desktop/src/renderer/settings-categories.tsx', text: null, thinking: null },
    { name: 'read_file', preview: 'apps/desktop/src/renderer/models.css', text: null, thinking: null },
    { name: 'edit_file', preview: 'apps/desktop/src/renderer/models.css', text: null, thinking: null },
    { name: 'exec_command', preview: 'npm run build', text: null, thinking: null },
    { name: 'exec_command', preview: 'node scripts/test-markdown-settings.mjs', text: null, thinking: null },
    { name: 'write_file', preview: 'docs/guide/conversation.md', text: null, thinking: null },
    { name: 'model', text: 'Startup passed. The desktop is using the expected version. I am checking the reply and file preview next.', thinking: 'The startup check confirms the build identity. It does not yet verify the conversation or the image viewer.' },
  ].map((item, index) => ({ ...item, cursor: index + 1, id: `preview-${index}`, at: now, outcome: 'succeeded',
    preview: item.preview ?? (item.name === 'run_shell' ? 'node scripts/test-login-startup.mjs' : null),
    ...(index === 1 ? { origin: { modelAttemptId: 'preview-0', callId: 'startup' } } : {}),
    calls: item.name === 'model' ? [{ id: index ? 'screen' : 'startup', name: index ? 'screen_observe' : 'run_shell', preview: index ? 'Ada' : 'node scripts/test-login-startup.mjs' }] : [],
    proposals: item.name === 'model' ? [index ? 'screen_observe' : 'run_shell'] : [], truncated: false }));
  const answer = (res, value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  return { snapshot, models, clients, running, setImage(bytes) {
    png = bytes;
    tasks[0].revision++;
    tasks[0].continuation.result.files = [{ path: 'release-checklist.png', hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }];
    for (const client of clients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++snapshot.sequence, task: tasks[0] })}\n\n`);
  }, handle(req, res, url) {
    if (url.pathname.startsWith('/v1/plugins')) {
      plugins ??= pluginPreviewFixture();
      void plugins.then(value => value.handle(req, res, url)).catch(error => { res.statusCode = 503; answer(res, { message: error.message }); });
    }
    else if (url.pathname === '/v1/conversation/page') {
      let body = ''; req.on('data', value => { body += value; }); req.on('end', () => {
        const page = JSON.parse(body || '{}'), query = page.query?.toLowerCase() ?? '';
        const selected = snapshot.messages.filter(message => (!page.included || page.included.includes(message.commandId)) &&
          (!page.excluded || !page.excluded.includes(message.commandId)) && (!page.before || message.sequence < page.before) &&
          (!query || [message.content, ...snapshot.handling.filter(item => item.commandId === message.commandId).flatMap(item => item.consequences.map(value => value.text ?? value.question ?? ''))].some(text => text.toLowerCase().includes(query))));
        answer(res, { ...snapshot, messages: selected.slice(-(page.limit ?? 100)), handling: snapshot.handling.filter(item => selected.some(message => message.commandId === item.commandId)), history: { olderCursor: null, pageSize: page.limit ?? 100 } });
      });
    }
    else if (url.pathname === '/v1/conversation') answer(res, snapshot);
    else if (url.pathname === '/v1/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': ready\n\n'); clients.add(res); res.on('close', () => clients.delete(res)); }
    else if (url.pathname === '/v1/models' || url.pathname === '/v1/models/refresh') answer(res, models);
    else if (url.pathname === '/v1/models/embedding/refresh') answer(res, models.embeddingMetadata ?? { id: 'openai/text-embedding-3-small', name: 'Embedding fixture', observedAt: '', modalities: [], endpoints: [], intelligence: null, error: 'Fixture metadata unavailable' });
    else if (url.pathname === '/v1/models/discord') answer(res, { connected: false, access: 'read-only' });
    else if (url.pathname === '/v1/tasks/progress') answer(res, url.searchParams.get('id') === running ? [{ at: now, state: 'active', message: true, text: 'The new build starts cleanly. I am checking replies and the file viewer now.' }] : []);
    else if (url.pathname === '/v1/tasks/thread') answer(res, { items: thread, olderCursor: null });
    else if (url.pathname === '/v1/tasks/thread-evidence') answer(res, { fields: [{ cursor: 1, path: '$.arguments.command', text: 'node scripts/test-login-startup.mjs', nextOffset: null }, { cursor: 2, path: '$.result.stdout', text: 'Startup passed. Installed build identity verified.', nextOffset: null }], nextCursor: null });
    else if (url.pathname === '/v1/tasks/artifact' && png) answer(res, { taskId: done, ...tasks[0].continuation.result.files[0], mediaType: 'image/png', base64: png.toString('base64') });
    else { res.statusCode = 503; answer(res, { message: 'Not part of this product preview.' }); }
  } };
}
