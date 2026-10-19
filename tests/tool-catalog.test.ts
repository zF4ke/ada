import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { taskToolCatalog, resolveToolDiscovery, registeredDeferredTools } from '../apps/server/src/work/tool-catalog.ts';
import { discoveredToolNames } from '../apps/server/src/work/tool-discovery-store.ts';
import { workTools } from '../apps/server/src/work/tools.ts';
import { delegationTools } from '../apps/server/src/work/delegation.ts';
import { memoryReviewAdapters } from '../apps/server/src/knowledge/review-jobs.ts';
import { knowledgeTools, knowledgeWriteTool, consolidationTool } from '../apps/server/src/knowledge/tools.ts';
import { taskInstructions } from '../apps/server/src/work/instructions.ts';

const complete = [...workTools, ...delegationTools, ...knowledgeTools, knowledgeWriteTool, consolidationTool];
const names = (tools: ReturnType<typeof taskToolCatalog>) => tools.map(tool => tool.function.name);

test('Google discovery loads Calendar and Tasks together before searching the Calendar interface', () => {
  const initial = taskToolCatalog(complete);
  assert.ok(!names(initial).includes('calendar_events'));
  const google = resolveToolDiscovery({ families: ['google'] }, complete);
  assert.deepEqual(google.loaded, ['calendar_events', 'calendar_list', 'calendar_task_lists', 'calendar_tasks', 'calendar_write_event', 'calendar_write_task']);
  assert.ok(google.loaded.every(name => names(taskToolCatalog(complete, google.loaded)).includes(name)));
});

test('integration guides follow exposed tools, including exact discovery and reconstructed catalogs', () => {
  const core = taskInstructions('owner', taskToolCatalog(complete));
  assert.ok(!core.includes('# Google Calendar and Tasks'));
  assert.ok(!core.includes('# Discord'));
  const loaded = resolveToolDiscovery({ names: ['calendar_events'] }, complete).loaded;
  const google = taskInstructions('owner', taskToolCatalog(complete, loaded));
  assert.match(google, /search both events and Tasks/);
  assert.match(google, /until you have checked Tasks/);
  assert.ok(!google.includes('# Discord'));
  assert.equal(taskInstructions('owner', taskToolCatalog(complete, [...loaded])), google);
  assert.ok(taskInstructions('owner', taskToolCatalog(complete, ['discord_read'])).includes('# Discord'));
  assert.ok(!taskInstructions('memory-review', taskToolCatalog(complete, loaded)).includes('# Google Calendar and Tasks'));
  assert.ok(!taskInstructions('owner', taskToolCatalog(complete.filter(tool => !tool.function.name.startsWith('calendar_')), loaded)).includes('# Google Calendar and Tasks'));
});

test('ordinary task catalog keeps native core tools and exposes every specialized family explicitly', () => {
  const core = taskToolCatalog(complete);
  assert.ok(core.length < complete.length / 2);
  assert.ok(Buffer.byteLength(JSON.stringify(core)) < Buffer.byteLength(JSON.stringify(complete)));
  for (const name of ['read_task_history', 'compact_task_context', 'read_file', 'write_file', 'apply_patch', 'exec_command', 'write_stdin', 'finish_task', 'ask_owner', 'list_skills', 'read_skill']) assert.ok(names(core).includes(name), name);
  assert.ok(!names(core).includes('browser_open'));
  const listing = resolveToolDiscovery({}, complete);
  assert.deepEqual(listing.loaded, []);
  const all = resolveToolDiscovery({ families: listing.families.map(family => family.id) }, complete);
  assert.deepEqual(new Set(names(taskToolCatalog(complete, all.loaded)).filter(name => name !== 'discover_tools')), new Set(names(complete)));
  assert.ok(registeredDeferredTools().every(name => names(complete).includes(name)), 'Registered family names must have real native schemas.');
  assert.deepEqual(resolveToolDiscovery({ names: ['browser_open'] }, registeredDeferredTools()).loaded, ['browser_open']);
});

test('exact names load their current native schemas without authorizing other tools or hiding new core tools', () => {
  const result = resolveToolDiscovery({ names: ['browser_open'] }, complete), loaded = taskToolCatalog(complete, result.loaded);
  assert.equal(loaded.find(tool => tool.function.name === 'browser_open'), complete.find(tool => tool.function.name === 'browser_open'));
  assert.ok(!names(loaded).includes('browser_upload'));
  assert.throws(() => resolveToolDiscovery({ names: ['invented'] }, complete), /unavailable/);
  assert.throws(() => resolveToolDiscovery({ families: ['browser'], unexpected: true }, complete), /Use discover_tools/);
  const future = { type: 'function' as const, function: { name: 'future_core', description: 'New core capability.', parameters: {} } };
  assert.ok(taskToolCatalog([...complete, future]).includes(future));
});

test('authority-ineligible families remain unavailable even with saved discovered names', () => {
  const review = complete.filter(tool => memoryReviewAdapters.has(tool.function.name));
  assert.equal(taskToolCatalog(review, ['browser_open', 'delegate_task']), review);
  assert.throws(() => resolveToolDiscovery({ families: ['browser'] }, review), /unavailable/);
  assert.ok(!names(taskToolCatalog(complete.filter(tool => tool.function.name !== 'browser_open'), ['browser_open'])).includes('browser_open'));
});

test('only sent successful released discovery receipts expose names from this task journal', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE operation(operation_id TEXT,task_id TEXT,adapter TEXT);
    CREATE TABLE operation_attempt(operation_id TEXT,outcome TEXT,released INTEGER,sent_at TEXT,result TEXT);`);
  const add = (id: string, task: string, adapter: string, outcome: string, released: number, sent: string | null, loaded: unknown[]) => {
    db.prepare('INSERT INTO operation VALUES(?,?,?)').run(id, task, adapter);
    db.prepare('INSERT INTO operation_attempt VALUES(?,?,?,?,?)').run(id, outcome, released, sent, JSON.stringify({ loaded }));
  };
  try {
    add('success', 'owner', 'discover_tools', 'succeeded', 1, 'sent', ['browser_open', 'browser_open', 7]);
    add('failed', 'owner', 'discover_tools', 'failed', 1, 'sent', ['browser_upload']);
    add('pending', 'owner', 'discover_tools', 'pending', 0, 'sent', ['browser_close']);
    add('unsent', 'owner', 'discover_tools', 'succeeded', 1, null, ['browser_download']);
    add('other-task', 'child', 'discover_tools', 'succeeded', 1, 'sent', ['delegate_task']);
    add('other-tool', 'owner', 'read_file', 'succeeded', 1, 'sent', ['screen_observe']);
    assert.deepEqual(discoveredToolNames(db, 'owner'), ['browser_open']);
    assert.deepEqual(discoveredToolNames(db, 'child'), ['delegate_task']);
  } finally { db.close(); }
});
