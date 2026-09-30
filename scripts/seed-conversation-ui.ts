import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';

const path = join(process.argv[2]!, 'ada.sqlite'), store = new ConversationStore(path);
try {
  for (let index = 1; index <= Number(process.argv[3] ?? 10000); index++) store.accept({ version: 1, conversationId: 'main', commandId: randomUUID(), content: `History fixture ${index}. Retained Unicode café 日本語.` });
} finally { store.close(); }
const db = new Database(path);
try {
  // This layout fixture has quiet, already handled notes and makes no model calls.
  db.exec("UPDATE input_handling SET status='handled',value=json_set(value,'$.status','handled'); UPDATE input_command SET handling='handled'");
} finally { db.close(); }
