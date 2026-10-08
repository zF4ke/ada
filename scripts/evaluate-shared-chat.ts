import historyQuestion from '../resources/prompts/tests/screen-history-conformance.md';
import question from '../resources/prompts/tests/screen-chat-conformance.md';
import { createCanvas } from '@napi-rs/canvas';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { SharedScreen } from '../apps/server/src/work/shared-screen.ts';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Use --live for an isolated Luna screen-chat check.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen chat '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const model = 'codex/gpt-6-luna';
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription' }], embedding: null });
  const models = new ModelService(persistence, directory), screens = new SharedScreen();
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, screens);
  const lifetime = new AbortController(), began = Date.now();
  const timer = setTimeout(() => lifetime.abort(new Error('Screen chat timed out.')), 180000);
  let producer: Promise<void> | undefined;
  try {
    await models.initialize();
    const label = randomUUID().slice(0, 8).toUpperCase(), previousLabel = randomUUID().slice(0, 8).toUpperCase();
    const history = process.argv.includes('--history');
    const canvas = createCanvas(640, 320), context = canvas.getContext('2d');
    context.fillStyle = '#fff'; context.fillRect(0, 0, 640, 320);
    context.fillStyle = '#000'; context.font = 'bold 56px sans-serif'; context.fillText(previousLabel, 60, 170);
    const previousJpeg = canvas.toBuffer('image/jpeg').toString('base64');
    context.fillStyle = '#fff'; context.fillRect(0, 0, 640, 320); context.fillStyle = '#000'; context.fillText(label, 60, 170);
    const jpeg = canvas.toBuffer('image/jpeg').toString('base64');
    const share = screens.start({ id: randomUUID(), name: 'Synthetic screen', kind: 'window', startedAt: new Date().toISOString() });
    producer = (async () => {
      while (!lifetime.signal.aborted) {
        const request = await screens.next(share.id, lifetime.signal);
        if (request) screens.deliver({ requestId: request.id, shareId: share.id, presentedAt: new Date().toISOString(), encodedAt: new Date().toISOString(), width: 640, height: 320, jpeg, ...(history ? { history: [{ presentedAt: share.startedAt, encodedAt: share.startedAt, width: 640, height: 320, jpeg: previousJpeg }] } : {}) });
      }
    })().catch(error => { if (!lifetime.signal.aborted) throw error; });
    const commandId = randomUUID();
    await persistence.accept({ version: 1, commandId, conversationId: 'main', content: history ? historyQuestion : question });
    interpreter.kick();
    while (!lifetime.signal.aborted) {
      const handling = await persistence.interpretation('get', commandId);
      if (handling?.status === 'failed') throw new Error(handling.error);
      if (handling?.status === 'handled') {
        const replies = handling.consequences.flatMap(item => item.kind === 'reply' ? [item.text] : []).join('\n');
        if (!replies.includes(label) || history && (!replies.includes(previousLabel) || replies.indexOf(previousLabel) > replies.indexOf(label))) throw new Error('The reply did not contain the label supplied only in pixels.');
        console.log(JSON.stringify({ pass: true, model, history, durationMs: Date.now() - began, directory })); return;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    lifetime.signal.throwIfAborted();
  } finally {
    clearTimeout(timer); lifetime.abort(); screens.close(); await producer;
    await interpreter.close(); await models.close(); await persistence.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
