import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { readTaskThread, taskThreadPolicy, redactTaskText } from '../apps/server/src/work/task-thread.ts';
import { readThreadEvidence } from '../apps/server/src/work/task-thread-evidence.ts';
import { emptyThreadPages, mergeEarlierThread, mergeLatestThread } from '../apps/desktop/src/renderer/task-thread-pages.ts';
import type { TaskThreadItem } from '../packages/protocol/src/task-thread.ts';
import { representedThreadCalls, pendingThreadCalls } from '../apps/desktop/src/renderer/task-tool-presentation.ts';

function fixture() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE operation(operation_id TEXT,task_id TEXT,adapter TEXT,request TEXT,effect_key TEXT);
    CREATE TABLE operation_attempt(operation_id TEXT,attempt_id TEXT,attempt_number INTEGER,admitted_at TEXT,ended_at TEXT,outcome TEXT,retry_at TEXT,result TEXT);
    CREATE TABLE model_attempt(attempt_id TEXT,value TEXT);
    CREATE TABLE erased_task(task_id TEXT);`);
  const add = (id: string, adapter: string, result: unknown, task = 'task', request: unknown = {}) => {
    db.prepare('INSERT INTO operation(operation_id,task_id,adapter,request) VALUES(?,?,?,?)').run(id, task, adapter, JSON.stringify(request));
    db.prepare('INSERT INTO operation_attempt VALUES(?,?,1,?,NULL,?,NULL,?)').run(id, id, '2026-10-14T05:00:00Z', 'succeeded', JSON.stringify(result));
  };
  return { db, add };
}
test('thread rows expose bounded redacted commands and exact proposal/execution identities', () => {
  const { db, add } = fixture();
  try {
    add('model', 'model', { tools: [{ id: 'call-shell', name: 'exec_command', arguments: { cmd: 'npm run build', api_key: 'PRIVATE' } }, { id: 'call-file', name: 'read_file', arguments: { path: 'src/main.ts' } }] });
    add('execution', 'exec_command', { stdout: 'Not loaded in the list.' }, 'task', { cmd: 'npm run build; api_key=PRIVATE' });
    db.prepare('UPDATE operation SET effect_key=? WHERE operation_id=?').run('tool:model:call-shell', 'execution');
    const items = readTaskThread(db, 'task').items;
    assert.equal(items[0]!.calls?.[0]?.preview, 'npm run build');
    assert.equal(items[0]!.calls?.[1]?.preview, 'src/main.ts');
    assert.equal(items[1]!.preview, 'npm run build; api_key=[redacted]');
    assert.deepEqual(items[1]!.origin, { modelAttemptId: 'model', callId: 'call-shell' });
    assert.deepEqual(pendingThreadCalls(items[0]!, representedThreadCalls(items)).map(call => call.name), ['read_file']);
    assert.equal(pendingThreadCalls(items[0]!, representedThreadCalls([{ ...items[1]!, origin: { modelAttemptId: 'other', callId: 'call-shell' } }])).length, 2, 'A different model turn cannot hide this call.');
    assert.ok(!JSON.stringify(items).includes('PRIVATE')); assert.ok(!JSON.stringify(items).includes('Not loaded'));
    const details = readThreadEvidence(db, 'task', 'model', { call: 1 });
    assert.ok(details.fields.some(field => field.text === 'src/main.ts'));
    assert.ok(!JSON.stringify(details).includes('npm run build'));
    assert.throws(() => readThreadEvidence(db, 'task', 'execution', { call: 0 }), /model/);
  } finally { db.close(); }
});
test('tool previews are bounded before full evidence is transferred', () => {
  const { db, add } = fixture();
  try {
    add('large', 'run_shell', { stdout: 'Do not transfer me'.repeat(100000) }, 'task', { command: 'x'.repeat(50000), password: 'SECRET' });
    const page = readTaskThread(db, 'task');
    assert.equal(page.items[0]!.preview?.length, taskThreadPolicy.previewCharacters + 1);
    assert.ok(page.items[0]!.preview?.endsWith('…'));
    assert.ok(JSON.stringify(page).length < 1000);
    add('unicode', 'read_file', {}, 'task', { path: '🧠'.repeat(300) });
    const unicode = readTaskThread(db, 'task').items.at(-1)!.preview!;
    assert.equal(unicode, '🧠'.repeat(taskThreadPolicy.previewCharacters) + '…');
  } finally { db.close(); }
});
test('task thread pages its entire durable activity in chronological order without cross-task rows', () => {
  const { db, add } = fixture();
  try {
    for (let n = 0; n < 75; n++) add(String(n), 'read_file', { text: `source ${n}` });
    add('other', 'model', { text: 'other private task' }, 'other');
    const latest = readTaskThread(db, 'task'), older = readTaskThread(db, 'task', latest.olderCursor!), oldest = readTaskThread(db, 'task', older.olderCursor!);
    assert.equal(latest.items.length, taskThreadPolicy.pageSize);
    assert.equal(oldest.olderCursor, null);
    assert.deepEqual([...oldest.items, ...older.items, ...latest.items].map(item => item.id), Array.from({ length: 75 }, (_, n) => String(n)));
    assert.throws(() => readTaskThread(db, 'task', -1), /cursor/);
    db.prepare('INSERT INTO erased_task VALUES(?)').run('task');
    assert.throws(() => readTaskThread(db, 'task'), /deleted/);
  } finally { db.close(); }
});
test('tool details page long output and field lists while excluding secret fields and model requests', () => {
  const { db, add } = fixture();
  try {
    const output = 'long output '.repeat(1700);
    add('shell', 'run_shell', { stdout: output, extra: Array.from({ length: 30 }, (_, n) => `item ${n}`), access_token: 'sensitive' }, 'task', { command: 'rg source', credentials: { key: 'private' } });
    add('model', 'model', {}, 'task', { messages: ['private system prompt'] });
    const first = readThreadEvidence(db, 'task', 'shell');
    assert.equal(first.fields[0]!.text, 'rg source');
    const field = first.fields.find(field => field.path === '$.result.stdout')!;
    let content = field.text, offset = field.nextOffset;
    while (offset !== null) { const next = readThreadEvidence(db, 'task', 'shell', { field: field.cursor, offset }).fields[0]!; content += next.text; offset = next.nextOffset; }
    assert.equal(content, output);
    assert.notEqual(first.nextCursor, null);
    const last = readThreadEvidence(db, 'task', 'shell', { after: first.nextCursor! });
    assert.ok(last.fields.length > 0);
    assert.ok(!JSON.stringify([first, last]).includes('sensitive'));
    assert.ok(!JSON.stringify([first, last]).includes('private'));
    assert.deepEqual(readThreadEvidence(db, 'task', 'model').fields, []);
    assert.throws(() => readThreadEvidence(db, 'other', 'shell'), /this task/);
  } finally { db.close(); }
});
test('task thread retains failed attempts and evidence selects the exact attempt, including retries', () => {
  const { db, add } = fixture();
  try {
    add('shell', 'run_shell', { stderr: 'first failure' });
    db.prepare("UPDATE operation_attempt SET outcome='failed' WHERE attempt_id='shell'").run();
    db.prepare('INSERT INTO operation_attempt VALUES(?,?,2,?,NULL,?,NULL,?)').run('shell', 'retry', '2026-10-14T05:01:00Z', 'succeeded', JSON.stringify({ stdout: 'second success' }));
    const page = readTaskThread(db, 'task');
    assert.deepEqual(page.items.map(item => [item.id, item.outcome]), [['shell', 'failed'], ['retry', 'succeeded']]);
    assert.equal(readThreadEvidence(db, 'task', 'shell').fields[0]!.text, 'first failure');
    assert.equal(readThreadEvidence(db, 'task', 'retry').fields[0]!.text, 'second success');
  } finally { db.close(); }
});
test('tool evidence masks credentials across page boundaries without changing content offsets', () => {
  const { db, add } = fixture();
  try {
    add('shell', 'run_shell', { stdout: 'x'.repeat(7990) + ' Bearer ' + 'private'.repeat(40) + '\nend' });
    const first = readThreadEvidence(db, 'task', 'shell').fields[0]!;
    const second = readThreadEvidence(db, 'task', 'shell', { field: first.cursor, offset: first.nextOffset! }).fields[0]!;
    assert.ok(!JSON.stringify([first, second]).includes('private'));
    assert.equal(first.text.length, 8000);
    assert.ok(second.text.endsWith('\nend'));
  } finally { db.close(); }
});
test('tool evidence continuation preserves supplementary Unicode characters across SQLite pages', () => {
  const { db, add } = fixture();
  try {
    const text = '日本語🧠'.repeat(3000);
    add('file', 'read_file', { text });
    const first = readThreadEvidence(db, 'task', 'file').fields[0]!;
    const second = readThreadEvidence(db, 'task', 'file', { field: first.cursor, offset: first.nextOffset! }).fields[0]!;
    assert.equal(first.text + second.text, text);
  } finally { db.close(); }
});
test('model-only coordinator proposals remain inspectable without narratives or exposed prompts', () => {
  const { db, add } = fixture();
  try {
    add('model', 'model', { tools: [{ name: 'read_task_history', arguments: { offset: 8000, api_key: 'PRIVATE' } }, { name: 'compact_task_context', arguments: { note: 'Keep verified work' } }] }, 'task', { messages: ['private system prompt'] });
    const page = readTaskThread(db, 'task');
    assert.deepEqual(page.items[0]!.proposals, ['read_task_history', 'compact_task_context']);
    assert.equal(page.items[0]!.text, null);
    const evidence = readThreadEvidence(db, 'task', 'model');
    assert.ok(evidence.fields.some(field => field.path.includes('offset') && field.text === '8000'));
    for (const text of ['PRIVATE', 'private system prompt']) assert.ok(!JSON.stringify(evidence).includes(text));
  } finally { db.close(); }
});
test('reader exposes and fills missing ranges after more than one page arrives between refreshes', () => {
  const item = (cursor: number): TaskThreadItem => ({ cursor, id: String(cursor), at: '2026-10-14T05:00:00Z', endedAt: null, name: 'model', outcome: 'succeeded', text: null, thinking: null, proposals: [], truncated: false, retryAt: null });
  const page = (start: number, end: number, olderCursor: number | null) => ({ items: Array.from({ length: end - start + 1 }, (_, index) => item(start + index)), olderCursor });
  let state = mergeLatestThread(emptyThreadPages(), page(31, 60, 31));
  state = mergeLatestThread(state, page(101, 130, 101));
  assert.deepEqual(state.gaps, [{ before: 101, after: 60 }]);
  state = mergeEarlierThread(state, page(71, 100, 71), state.gaps[0]);
  assert.deepEqual(state.gaps, [{ before: 71, after: 60 }]);
  state = mergeEarlierThread(state, page(41, 70, 41), state.gaps[0]);
  assert.deepEqual(state.gaps, []);
  assert.equal(state.items.length, 100);
  assert.equal(state.older, 31);
});
test('watched older pending attempts update without retrieving unrelated latest pages', () => {
  const { db, add } = fixture();
  try {
    add('pending', 'run_shell', {});
    db.prepare("UPDATE operation_attempt SET outcome='pending' WHERE attempt_id='pending'").run();
    for (let n = 0; n < 70; n++) add(String(n), 'read_file', {});
    assert.ok(!readTaskThread(db, 'task').items.some(item => item.id === 'pending'));
    db.prepare("UPDATE operation_attempt SET outcome='succeeded' WHERE attempt_id='pending'").run();
    assert.deepEqual(readTaskThread(db, 'task', undefined, ['pending']).items.map(item => [item.id, item.outcome]), [['pending', 'succeeded']]);
    assert.deepEqual(readTaskThread(db, 'other', undefined, ['pending']).items, []);
    assert.throws(() => readTaskThread(db, 'task', undefined, Array.from({ length: 31 }, () => 'id')), /watched/);
  } finally { db.close(); }
});
test('known inline credential patterns remain masked in JSON and arbitrary-length continued fields', () => {
  const { db, add } = fixture();
  try {
    assert.ok(!redactTaskText(JSON.stringify({ api_key: 'PRIVATE_SYNTHETIC_KEY' }))!.includes('PRIVATE_SYNTHETIC_KEY'));
    const text = 'Bearer ' + 'SYNTHETIC'.repeat(3000) + '\npassword="🙂secret"\nend';
    add('shell', 'run_shell', { stdout: text });
    let field = readThreadEvidence(db, 'task', 'shell').fields[0]!, content = field.text;
    while (field.nextOffset !== null) { field = readThreadEvidence(db, 'task', 'shell', { field: field.cursor, offset: field.nextOffset }).fields[0]!; content += field.text; }
    assert.ok(!content.includes('SYNTHETIC'));
    assert.ok(!content.includes('🙂secret'));
    assert.equal([...content].length, [...text].length);
    assert.ok(content.endsWith('\nend'));
  } finally { db.close(); }
});
test('task thread uses visible live thinking and bounded result excerpts without prompts or opaque data', () => {
  const { db, add } = fixture();
  try {
    add('model', 'model', { text: 'old', continuation: { opaque: 'encrypted private' } }, 'task', { messages: [{ content: 'secret prompt' }] });
    db.prepare('INSERT INTO model_attempt VALUES(?,?)').run('model', JSON.stringify({ text: 'Live answer', thinking: { text: 'Provider supplied thought' }, continuation: { secret: 'hidden' } }));
    add('file', 'read_file', { text: 'Bearer private-token\napi_key=private-key\n' + 'x'.repeat(50000) });
    const page = readTaskThread(db, 'task');
    assert.equal(page.items[0]!.thinking, 'Provider supplied thought');
    assert.equal(page.items[0]!.text, 'Live answer');
    assert.equal(page.items[1]!.truncated, false);
    assert.ok(!JSON.stringify(page.items[1]).includes('Bearer'));
    const serialized = JSON.stringify(page);
    for (const secret of ['secret prompt', 'encrypted private', 'hidden', 'private-token', 'private-key']) assert.ok(!serialized.includes(secret), secret);
    const evidence = readThreadEvidence(db, 'task', 'file');
    assert.ok(!JSON.stringify(evidence).includes('private-token'));
    assert.ok(!JSON.stringify(evidence).includes('private-key'));
    const visible = readThreadEvidence(db, 'task', 'model');
    assert.deepEqual(visible.fields.map(field => field.text), ['Live answer', 'Provider supplied thought']);
    assert.ok(!JSON.stringify(visible).includes('secret prompt'));
  } finally { db.close(); }
});
