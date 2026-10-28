import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import Database from 'better-sqlite3';
import { taskToolCatalog, resolveToolDiscovery, registeredDeferredTools } from '../apps/server/src/work/tool-catalog.ts';
import { discoveredToolNames } from '../apps/server/src/work/tool-discovery-store.ts';
import { workTools } from '../apps/server/src/work/tools.ts';
import { delegationTools } from '../apps/server/src/work/delegation.ts';
import { memoryReviewAdapters } from '../apps/server/src/knowledge/review-jobs.ts';
import { knowledgeTools, knowledgeWriteTool, consolidationTool } from '../apps/server/src/knowledge/tools.ts';
import { taskInstructions } from '../apps/server/src/work/instructions.ts';
import { builtinPluginFixture, emptyBuiltinHome } from './builtin-plugin-fixture.ts';
import { join } from 'node:path';

const complete = [...workTools, ...delegationTools, ...knowledgeTools, knowledgeWriteTool, consolidationTool];
const names = (tools: ReturnType<typeof taskToolCatalog>) => tools.map(tool => tool.function.name);

test('public research stays in task-owned reads and completion accepts final text only',()=>{
 const initial=taskToolCatalog(complete);
 for(const name of ['web_search','read_web_sources','finish_task'])assert.ok(names(initial).includes(name));
 assert.ok(!names(complete).includes('research_web'));
 const validate=new Ajv({strict:false}).compile(workTools.find(tool=>tool.function.name==='finish_task')!.function.parameters);
 assert.equal(validate({summary:'An attributed final answer.',files:[],evidence:[],outcome:'completed'}),true);
 assert.equal(validate({summary:{researchOperationId:'10000000-0000-0000-0000-000000000001'},files:[],evidence:[],outcome:'completed'}),false);
});

test('Google discovery loads the enabled package Calendar and Tasks tools together', async () => {
  const home = await emptyBuiltinHome(), plugin = await builtinPluginFixture(home.path, 'google-calendar');
  try {
  const schemas = [...complete, ...plugin.tools.pluginSchemas(await plugin.runtime.catalog())], families = await plugin.tools.pluginFamilies();
  const initial = taskToolCatalog(schemas, [], families);
  assert.ok(!names(initial).includes('calendar_events'));
  const google = resolveToolDiscovery({ families: ['google'] }, schemas, families);
  assert.deepEqual(google.loaded, ['calendar_events', 'calendar_list', 'calendar_task_lists', 'calendar_tasks', 'calendar_write_event', 'calendar_write_task']);
  assert.ok(google.loaded.every(name => names(taskToolCatalog(schemas, google.loaded, families)).includes(name)));
  } finally { await plugin.close(); await home.close(); }
});

test('package-owned integration guides follow eligible exposed tools and reconstructed catalogs', async () => {
  const home = await emptyBuiltinHome(), googlePlugin = await builtinPluginFixture(join(home.path, 'google'), 'google-calendar'), discordPlugin = await builtinPluginFixture(join(home.path, 'discord'), 'discord');
  try {
  const googleSchemas = googlePlugin.tools.pluginSchemas(await googlePlugin.runtime.catalog()), discordSchemas = discordPlugin.tools.pluginSchemas(await discordPlugin.runtime.catalog());
  const schemas = [...complete, ...googleSchemas, ...discordSchemas], families = [...await googlePlugin.tools.pluginFamilies(), ...await discordPlugin.tools.pluginFamilies()];
  const guides = [...await googlePlugin.tools.pluginGuidance(names(googleSchemas)), ...await discordPlugin.tools.pluginGuidance(names(discordSchemas))];
  const exposed = (loaded: string[] = [], eligible = schemas) => taskToolCatalog(eligible, loaded, families);
  const core = taskInstructions('owner', exposed(), guides);
  assert.ok(!core.includes('# Google Calendar and Tasks'));
  assert.ok(!core.includes('# Discord'));
  const loaded = resolveToolDiscovery({ names: ['calendar_events'] }, schemas, families).loaded;
  const google = taskInstructions('owner', exposed(loaded), guides);
  assert.match(google, /search both events and Tasks/);
  assert.match(google, /until you have checked Tasks/);
  assert.ok(!google.includes('# Discord'));
  assert.equal(taskInstructions('owner', exposed([...loaded]), guides), google);
  assert.ok(taskInstructions('owner', exposed(['discord_read']), guides).includes('# Discord'));
  assert.ok(!taskInstructions('memory-review', exposed(loaded), guides).includes('# Google Calendar and Tasks'));
  assert.ok(!taskInstructions('owner', exposed(loaded, schemas.filter(tool => !tool.function.name.startsWith('calendar_'))), guides).includes('# Google Calendar and Tasks'));
  } finally { await googlePlugin.close(); await discordPlugin.close(); await home.close(); }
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
  assert.equal(memoryReviewAdapters.has('extract_document'), false); assert.equal(memoryReviewAdapters.has('find_document'), false);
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
