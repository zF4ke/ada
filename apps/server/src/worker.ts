import { parentPort, workerData } from 'node:worker_threads';
import { ConversationStore } from './store.ts';
import { CommandError, type InputCommand } from '../../../packages/protocol/src/index.ts';

export type StoreRequest = { id: number } & (
  { kind: 'accept'; command: InputCommand } | { kind: 'snapshot' } |
  { kind: 'events'; after: number } | { kind: 'close' }
);
const port = parentPort!;
try {
  const store = new ConversationStore(workerData.path);
  port.postMessage({ id: 0, value: store.runtime });
  port.on('message', (request: StoreRequest) => {
    try {
      let value;
      switch (request.kind) {
        case 'accept': value = store.accept(request.command); break;
        case 'snapshot': value = store.snapshot(); break;
        case 'events': value = store.events(request.after); break;
        case 'close': store.close(); port.close(); break;
      }
      port.postMessage({ id: request.id, value });
    } catch (error) {
      port.postMessage({ id: request.id, error: error instanceof CommandError ? error.code : 'storage_failure' });
    }
  });
} catch { port.postMessage({ id: 0, error: 'Storage could not be opened with the required engine and schema.' }); port.close(); }
