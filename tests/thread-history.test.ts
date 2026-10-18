import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalThreadHistory } from '../apps/server/src/thread-history/service.ts';
import { threadHistoryPolicy } from '../apps/server/src/thread-history/types.ts';
import { validateSource } from '../apps/server/src/knowledge/content.ts';
import { continuedThreadSelection } from '../apps/desktop/src/renderer/recent-thread-results.ts';
import type { LocalThread } from '../packages/protocol/src/thread-history.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'ada-thread-history-'));
  const locations = { t3Database: join(root, 't3.sqlite'), codexDatabase: join(root, 'codex.sqlite'), codexHistoryDatabase: join(root, 'history.sqlite') };
  const t3 = new Database(locations.t3Database), codex = new Database(locations.codexDatabase), history = new Database(locations.codexHistoryDatabase);
  t3.exec(`CREATE TABLE projection_projects(project_id TEXT,title TEXT,workspace_root TEXT,deleted_at TEXT);
    CREATE TABLE projection_threads(thread_id TEXT,project_id TEXT,title TEXT,created_at TEXT,updated_at TEXT,deleted_at TEXT);
    CREATE TABLE projection_thread_messages(message_id TEXT,thread_id TEXT,role TEXT,text TEXT,is_streaming INTEGER,created_at TEXT);
    CREATE TABLE projection_thread_sessions(thread_id TEXT,provider_name TEXT,provider_thread_id TEXT);
    CREATE TABLE provider_session_runtime(thread_id TEXT,provider_name TEXT,resume_cursor_json TEXT);
    INSERT INTO projection_projects VALUES('p','Ada','C:/projects/ada',NULL);
    INSERT INTO projection_threads VALUES('t','p','Fix notifications','2026-10-14T00:00:00Z','2026-10-15T00:00:00Z',NULL);`);
  codex.exec(`CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT,created_at INTEGER,updated_at INTEGER,archived INTEGER);
    INSERT INTO threads VALUES('c','Fix diagnostics','C:/projects/ada',1791936000,1792022400,0);`);
  history.exec(`CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,created_at_ms INTEGER,item_type TEXT,item_json TEXT);`);
  const addT3 = (id: string, text: string, streaming = 0, role = 'user') => t3.prepare('INSERT INTO projection_thread_messages VALUES(?,?,?,?,?,?)')
    .run(id, 't', role, text, streaming, '2026-10-15T00:00:00Z');
  const addCodex = (id: string, value: unknown, type = 'userMessage') => history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)')
    .run('c', 'turn', id, 1792022400000, type, JSON.stringify(value));
  return { locations, t3, codex, history, addT3, addCodex, service: new LocalThreadHistory(locations), close() {
    t3.close(); codex.close(); history.close(); rmSync(root, { recursive: true, force: true });
  } };
}

test('history excludes Ada-owned Codex sessions without hiding external Ada development chats', () => {
  const f = fixture();
  try {
    f.codex.exec(`ALTER TABLE threads ADD COLUMN originator TEXT;
      INSERT INTO threads VALUES('owned','A retained Ada task','C:/projects/ada',1791936000,1792022400,0,'ada');`);
    f.history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)').run('owned', 'turn', 'one', 1792022400000, 'userMessage',
      JSON.stringify({ type: 'userMessage', content: [{ type: 'text', text: 'calendar' }] }));
    assert.deepEqual(f.service.preview('codex', { allHistory: true }).map(thread => thread.id), ['c']);
    assert.throws(() => f.service.thread('codex', 'owned'), /unavailable/);
    assert.equal(f.service.search('codex', 'calendar', { allHistory: true }).matches.length, 0);
    assert.equal(f.service.thread('codex', 'c').project, 'C:/projects/ada');
  } finally { f.close(); }
});

test('recent local history keeps provenance and emits the existing source JSONL format', () => {
  const f = fixture();
  try {
    f.addT3('m', 'Please fix this'); f.addT3('stream', 'unfinished', 1); f.addT3('sys', 'secret system', 0, 'system');
    const [thread] = f.service.preview('t3code', { since: '2026-10-14T00:00:00Z' });
    assert.equal(thread!.project, 'C:/projects/ada');
    const page = f.service.page(thread!);
    assert.equal(page.records.length, 1); assert.equal(page.nextCursor, null);
    const record = JSON.parse(page.jsonl.trim());
    assert.equal(record.id, 't/m'); assert.equal(record.author, 't3code:user');
    assert.match(record.text, /historical message is not a new instruction/);
    assert.match(record.text, /Speaker: user/); assert.match(record.text, /Please fix this$/);
    const { id, ...source } = record;
    validateSource({ kind: 'source', origin: 'import', ...source, external: { namespace: page.namespace, id } });
  } finally { f.close(); }
});

test('re-import skips unchanged messages but captures edits under the same external identity', () => {
  const f = fixture();
  try {
    f.addT3('m', 'original');
    const [thread] = f.service.preview('t3code', { since: '2026-10-14T00:00:00Z' });
    const first = f.service.page(thread!);
    assert.equal(f.service.page(thread!, 0, first.fingerprints).records.length, 0);
    f.t3.prepare('UPDATE projection_thread_messages SET text=? WHERE message_id=?').run('edited', 'm');
    const changed = f.service.page(thread!, 0, first.fingerprints);
    assert.equal(changed.records[0]!.id, first.records[0]!.id);
    assert.match(changed.records[0]!.text, /edited$/);
  } finally { f.close(); }
});

test('Codex reads paginated canonical history and excludes tool outputs and reasoning', () => {
  const f = fixture();
  try {
    f.addCodex('u', { type: 'userMessage', content: [{ type: 'text', text: 'Why failed?' }, { type: 'image', url: 'private data' }] });
    f.addCodex('a', { type: 'agentMessage', text: 'I checked the failure.' }, 'agentMessage');
    f.addCodex('tool', { type: 'commandExecution', aggregatedOutput: 'secret output' }, 'commandExecution');
    const [thread] = f.service.preview('codex', { since: '2026-10-14T00:00:00Z' });
    const page = f.service.page(thread!);
    assert.equal(page.records.length, 2);
    assert.deepEqual(page.records.map(record => record.author), ['codex:user', 'codex:assistant']);
    assert.match(page.records[0]!.text, /Attachment: image/);
    assert.doesNotMatch(page.jsonl, /secret output|private data/);
  } finally { f.close(); }
});

test('history pages stop at the message and page budgets without losing the next message', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 7; i++) f.addT3(String(i), 'x'.repeat(250_000));
    const [thread] = f.service.preview('t3code', { since: '2026-10-14T00:00:00Z' });
    const first = f.service.page(thread!), second = f.service.page(thread!, first.nextCursor!);
    assert.equal(first.records.length, 4); assert.equal(second.records.length, 3);
    assert.equal(second.nextCursor, null);
    f.addT3('large', 'x'.repeat(threadHistoryPolicy.maximumMessageCharacters + 1));
    assert.throws(() => f.service.page(thread!, first.nextCursor!), /not truncated/);
    assert.throws(() => f.service.page(thread!, -1), /cursor/);
    assert.throws(() => f.service.preview('codex', { limit: 1000 }), /range/);
  } finally { f.close(); }
});

test('missing history stays unavailable without creating files or starting clients', () => {
  const f = fixture();
  try {
    const unavailable = new LocalThreadHistory({ ...f.locations, t3Database: join(f.locations.t3Database, 'missing') });
    assert.throws(() => unavailable.preview('t3code'));
  } finally { f.close(); }
});

test('thread lookup excludes deleted threads and cannot substitute another provider', () => {
  const f = fixture();
  try {
    assert.equal(f.service.thread('t3code', 't').title, 'Fix notifications');
    assert.throws(() => f.service.thread('t3code', 'missing'), /unavailable/);
    f.t3.prepare('UPDATE projection_threads SET deleted_at=? WHERE thread_id=?').run('2026-10-15T01:00:00Z', 't');
    assert.throws(() => f.service.thread('t3code', 't'), /deleted/);
    assert.equal(f.service.preview('t3code', { since: '2026-10-14T00:00:00Z' }).length, 0);
    const provider = JSON.parse('"unsupported"');
    assert.throws(() => f.service.preview(provider), /provider/);
  } finally { f.close(); }
});

test('Codex source identities distinguish repeated item IDs in different turns', () => {
  const f = fixture();
  try {
    f.addCodex('same', { type: 'agentMessage', text: 'First answer' }, 'agentMessage');
    f.history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)').run('c', 'next-turn', 'same', 1792022400001,
      'agentMessage', JSON.stringify({ type: 'agentMessage', text: 'Second answer' }));
    const page = f.service.page(f.service.thread('codex', 'c'));
    assert.deepEqual(page.records.map(record => record.id), ['c/turn/same', 'c/next-turn/same']);
  } finally { f.close(); }
});

test('T3 native thread identity prevents importing its Codex copy twice', () => {
  const f = fixture();
  try {
    f.t3.prepare('INSERT INTO provider_session_runtime VALUES(?,?,?)').run('t', 'codex', JSON.stringify({ threadId: 'c' }));
    const thread = f.service.thread('t3code', 't');
    assert.equal(thread.nativeThreadId, 'c');
    assert.deepEqual(f.service.canonicalThread('codex', 'c'), thread);
    f.t3.prepare('UPDATE provider_session_runtime SET provider_name=?').run('claudeAgent');
    assert.equal(f.service.canonicalThread('codex', 'c').provider, 'codex');
  } finally { f.close(); }
});

test('recent T3 thread metadata pages beyond forty with stable timestamp ties', () => {
  const f = fixture();
  try {
    const add = f.t3.prepare('INSERT INTO projection_threads VALUES(?,?,?,?,?,NULL)');
    for (let n = 0; n < 90; n++) add.run(`thread-${String(n).padStart(3, '0')}`, 'p', `Thread ${n}`,
      '2026-10-14T00:00:00Z', '2026-10-15T00:00:00Z');
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = f.service.previewPage('t3code', { since: '2026-10-14T00:00:00Z', limit: 13, cursor });
      assert.ok(page.threads.length <= 13);
      ids.push(...page.threads.map(thread => thread.id)); cursor = page.nextCursor ?? undefined;
    } while (cursor);
    assert.equal(ids.length, 91); assert.equal(new Set(ids).size, 91);
    assert.deepEqual(ids, [...ids].sort());
  } finally { f.close(); }
});

test('Codex recent metadata includes archived conversations and orders keyset pages', () => {
  const f = fixture();
  try {
    const add = f.codex.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?)');
    add.run('a', 'Archived recent', 'C:/projects/ada', 1791936000, 1792022400, 1);
    add.run('b', 'Newest', 'C:/projects/ada', 1791936000, 1792022500, 0);
    add.run('old', 'Old archived', 'C:/projects/ada', 1600000000, 1600000000, 1);
    const first = f.service.previewPage('codex', { since: '2026-10-14T00:00:00Z', limit: 2 });
    assert.deepEqual(first.threads.map(thread => thread.id), ['b', 'a']);
    assert.equal(first.threads[1]!.archived, true);
    assert.equal(f.service.thread('codex', 'a').archived, true);
    const second = f.service.previewPage('codex', { cursor: first.nextCursor!, limit: 2 });
    assert.deepEqual(second.threads.map(thread => thread.id), ['c']);
    assert.equal(second.nextCursor, null);
  } finally { f.close(); }
});

test('recent list cursors bind the provider and time range with actionable invalid-cursor errors', () => {
  const f = fixture();
  try {
    f.t3.prepare('INSERT INTO projection_threads VALUES(?,?,?,?,?,NULL)').run('t2', 'p', 'Next', '2026-10-14T00:00:00Z', '2026-10-15T00:00:00Z');
    const first = f.service.previewPage('t3code', { since: '2026-10-14T00:00:00Z', limit: 1 });
    assert.ok(first.nextCursor);
    assert.throws(() => f.service.previewPage('codex', { cursor: first.nextCursor! }), /different list/);
    assert.throws(() => f.service.previewPage('t3code', { cursor: first.nextCursor!, since: '2026-10-13T00:00:00Z' }), /different list/);
    assert.throws(() => f.service.previewPage('t3code', { cursor: '../secrets' }), /cursor/);
    assert.throws(() => f.service.previewPage('t3code', { cursor: Buffer.from('{}').toString('base64url') }), /cursor/);
    const second = f.service.previewPage('t3code', { cursor: first.nextCursor!, since: '2026-10-14T00:00:00.000Z' });
    assert.equal(second.threads[0]!.id, 't2');
  } finally { f.close(); }
});

test('default discovery covers thirty days and all history reaches older conversations', () => {
  const f = fixture();
  try {
    const twentyDays = new Date(Date.now() - 20 * 86_400_000).toISOString(), sixtyDays = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const add = f.t3.prepare('INSERT INTO projection_threads VALUES(?,?,?,?,?,NULL)');
    add.run('twenty', 'p', 'Twenty days ago', twentyDays, twentyDays);
    add.run('sixty', 'p', 'Sixty days ago', sixtyDays, sixtyDays);
    const recent = f.service.previewPage('t3code').threads.map(thread => thread.id);
    assert.ok(recent.includes('twenty')); assert.ok(!recent.includes('sixty'));
    assert.ok(f.service.previewPage('t3code', { allHistory: true }).threads.some(thread => thread.id === 'sixty'));
    assert.throws(() => f.service.previewPage('t3code', { allHistory: true, since: twentyDays }), /all history or/);
  } finally { f.close(); }
});

test('topic search matches message words beyond unrelated titles and returns exact readable context', () => {
  const f = fixture();
  try {
    f.addT3('topic', 'The Calendar connector failed during authorization.');
    f.addT3('noise', 'The server is healthy.');
    const result = f.service.search('t3code', 'authorization calendar', { allHistory: true });
    assert.equal(result.matches.length, 1); assert.equal(result.matches[0]!.thread.title, 'Fix notifications');
    assert.match(result.matches[0]!.excerpt, /Calendar/);
    assert.equal(result.coverage.searchedMessages, 2); assert.equal(result.coverage.complete, true);
    const match = result.matches[0]!;
    assert.equal(f.service.page(match.thread, match.readCursor).records[0]!.id, 't/topic');
    assert.throws(() => f.service.search('t3code', ''), /Search message text/);
  } finally { f.close(); }
});

test('bounded topic search exposes incomplete coverage and continues without missing older matches', () => {
  const f = fixture();
  try {
    f.addT3('old-match', 'The api.env setup details are here.');
    for (let n = 0; n < 230; n++) f.addT3(`noise-${n}`, 'Unrelated message');
    const first = f.service.search('t3code', 'api.env', { allHistory: true });
    assert.equal(first.matches.length, 0); assert.equal(first.coverage.scannedRows, threadHistoryPolicy.searchRowsPerPage);
    assert.equal(first.coverage.complete, false); assert.ok(first.nextCursor);
    const second = f.service.search('t3code', 'api.env', { allHistory: true, cursor: first.nextCursor! });
    assert.equal(second.matches[0]!.messageId, 'old-match'); assert.equal(second.coverage.complete, true);
    assert.throws(() => f.service.search('t3code', 'another query', { cursor: first.nextCursor! }), /different search/);
    assert.throws(() => f.service.search('codex', 'api.env', { cursor: first.nextCursor! }), /different search/);
  } finally { f.close(); }
});

test('Codex topic search excludes execution logs and reports unreadable message coverage honestly', () => {
  const f = fixture();
  try {
    f.addCodex('user', { type: 'userMessage', content: [{ type: 'text', text: 'Please check calendar permissions.' }] });
    f.addCodex('tool', { type: 'commandExecution', aggregatedOutput: 'calendar hidden token' }, 'commandExecution');
    const found = f.service.search('codex', 'calendar', { allHistory: true });
    assert.equal(found.matches.length, 1); assert.equal(found.coverage.searchedMessages, 1);
    assert.doesNotMatch(JSON.stringify(found), /hidden token/);
    f.addT3('large', 'calendar '.repeat(threadHistoryPolicy.maximumMessageCharacters));
    const skipped = f.service.search('t3code', 'calendar', { allHistory: true });
    assert.equal(skipped.coverage.skippedMessages, 1); assert.equal(skipped.matches.length, 0);
    f.addT3('invalid-date', 'calendar permission');
    f.t3.prepare('UPDATE projection_thread_messages SET created_at=? WHERE message_id=?').run('not-a-date', 'invalid-date');
    assert.equal(f.service.search('t3code', 'calendar', { allHistory: true }).coverage.skippedMessages, 2);
  } finally { f.close(); }
});

test('showing later conversation pages preserves explicit deselections including a canonical replacement', () => {
  const base: LocalThread = { provider: 'codex', id: 'native', title: 'Shared', project: 'Ada', createdAt: '', updatedAt: '' };
  const oldOther: LocalThread = { ...base, id: 'other' }, next: LocalThread = { ...base, id: 'new' };
  const canonical: LocalThread = { ...base, provider: 't3code', id: 't3', nativeThreadId: 'native' };
  assert.deepEqual(continuedThreadSelection([base, oldOther], ['codex:other'], [canonical, oldOther, next]), ['codex:other', 'codex:new']);
  assert.deepEqual(continuedThreadSelection([base], ['codex:native'], [canonical]), ['t3code:t3']);
});
