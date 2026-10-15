import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import type { parseModelRequest } from '../apps/server/src/models/request.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools, type ToolExecution } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { InstalledSkills } from '../apps/server/src/work/skills.ts';
import { LocalThreadHistory } from '../apps/server/src/thread-history/service.ts';
import { threadHistoryPolicy } from '../apps/server/src/thread-history/types.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { parseInteractiveDocument, type InteractiveNode } from '../packages/protocol/src/interactive.ts';
import { evaluateInteractive } from '../packages/protocol/src/interactive-expression.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { JavaScriptResult } from '../apps/server/src/work/javascript/protocol.ts';
import taskGoal from '../resources/prompts/tests/native-capabilities-fixture.md';
import calculatorInput from '../resources/prompts/tests/native-calculator-fixture.md';

const model = 'codex/gpt-6.1-sol', effort = 'low' as const;
const detail = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Only host discovery is replaced: execution, persistence and installed-skill reads are real. */
class SyntheticTools extends LocalTools {
  constructor(private readonly fixture: string) { super(fixture, new WindowsProcess(resolve('dist/server/AdaJob.exe'))); }
  override async developmentContext(taskId: string) {
    return { taskId, taskWorkspace: this.workspace(taskId).root, sourceCheckout: null, skillRoots: [join(this.fixture, 'skills')], unslopSkill: null,
      skillCatalogTool: 'list_skills', executionHost: { name: 'synthetic-fixture', dataDirectory: this.fixture, toolsRunOn: 'server-host' } };
  }
  override async execute(taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    if (name !== 'list_skills' && name !== 'read_skill') return super.execute(taskId, attemptId, name, args, signal, authorize);
    if (!await authorize() || signal.aborted) return { outcome: 'cancelled', released: true, value: { error: 'Fixture stopped.' } };
    assert.equal(args.project, null, 'Fixture skill discovery must stay in its synthetic roots.');
    const installed = new InstalledSkills(this.fixture, { home: join(this.fixture, 'host'), codexHome: join(this.fixture, 'codex') });
    const projects = [this.workspace(taskId).root];
    const value = name === 'list_skills' ? await installed.catalog(projects, signal)
      : await installed.read(projects, String(args.id), String(args.path), Number(args.offset), Number(args.length), signal);
    return { outcome: 'succeeded', released: true, value };
  }
}

function externalHistory(directory: string) {
  const path = join(directory, 'synthetic-t3.sqlite'), db = new Database(path);
  const old = new Date(Date.now() - 120 * 86400_000).toISOString(), recent = new Date(Date.now() - 86400_000).toISOString();
  try {
    db.exec(`CREATE TABLE projection_projects(project_id TEXT,title TEXT,workspace_root TEXT,deleted_at TEXT);
      CREATE TABLE projection_threads(thread_id TEXT,project_id TEXT,title TEXT,created_at TEXT,updated_at TEXT,deleted_at TEXT);
      CREATE TABLE projection_thread_messages(message_id TEXT,thread_id TEXT,role TEXT,text TEXT,is_streaming INTEGER,created_at TEXT);
      CREATE TABLE projection_thread_sessions(thread_id TEXT,provider_name TEXT,provider_thread_id TEXT);
      CREATE TABLE provider_session_runtime(thread_id TEXT,provider_name TEXT,resume_cursor_json TEXT);
      INSERT INTO projection_projects VALUES('p','Synthetic','synthetic',NULL);`);
    for (const [id, at] of [['old', old], ['recent', recent]]) db.prepare('INSERT INTO projection_threads VALUES(?,?,?,?,?,NULL)').run(id, 'p', id, at, at);
    db.prepare('INSERT INTO projection_thread_messages VALUES(?,?,?,?,0,?)').run('m', 'old', 'user', 'ancientfixturetopic', old);
  } finally { db.close(); }
  const history = new LocalThreadHistory({ t3Database: path, codexDatabase: join(directory, 'absent-codex.sqlite'), codexHistoryDatabase: join(directory, 'absent-history.sqlite') });
  const result = { defaultDays: threadHistoryPolicy.recentDays, recentThreads: history.preview('t3code').length,
    allThreads: history.preview('t3code', { allHistory: true }).length, defaultOldMatches: history.search('t3code', 'ancientfixturetopic').matches.length,
    allOldMatches: history.search('t3code', 'ancientfixturetopic', { allHistory: true }).matches.length };
  assert.deepEqual(result, { defaultDays: 30, recentThreads: 1, allThreads: 2, defaultOldMatches: 0, allOldMatches: 1 });
  return { result, old };
}

async function configured(directory: string) {
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', effort }], embedding: null });
  const models = new ModelService(persistence, directory); await models.initialize();
  return { persistence, models };
}

async function taskCase(directory: string) {
  await mkdir(directory, { recursive: true });
  const { result: history, old } = externalHistory(directory), taskId = randomUUID();
  const workspace = join(directory, 'workspaces', taskId), skill = join(directory, 'skills', 'fixture-native-capability-check');
  const nativeMarker = randomUUID(), skillMarker = randomUUID(), nativeQuery = `nativefixture${randomUUID().replaceAll('-', '')}`;
  await mkdir(workspace, { recursive: true }); await mkdir(join(skill, 'references'), { recursive: true });
  await writeFile(join(skill, 'SKILL.md'), '---\nname: fixture-native-capability-check\ndescription: Read the synthetic native qualification marker.\n---\nRead references/marker.md and retain its skillMarker for this qualification.\n');
  await writeFile(join(skill, 'references', 'marker.md'), `skillMarker: ${skillMarker}\n`);
  await writeFile(join(workspace, 'input.json'), JSON.stringify({ start: 17, increment: 25, skillName: 'fixture-native-capability-check', nativeQuery }));
  await writeFile(join(workspace, 'external-history-contract.json'), JSON.stringify(history));
  const { persistence, models } = await configured(directory), tools = new SyntheticTools(directory), work = new WorkCoordinator(persistence, models, tools);
  const report: Record<string, unknown> = { taskId, directory, externalHistoryCheck: history, externalHistoryMode: 'deterministic synthetic databases; not live owner-history tools' }, began = performance.now();
  try {
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: `${nativeQuery}\nnativeMarker: ${nativeMarker}`, occurredAt: old } });
    const db = new Database(join(directory, 'ada.sqlite'));
    try {
      db.prepare('UPDATE memory_change SET recorded_at=? WHERE sequence=(SELECT change_sequence FROM knowledge_revision WHERE revision_id=?)').run(old, source.revisionId);
      db.prepare('UPDATE knowledge_revision SET recorded_at=? WHERE revision_id=?').run(old, source.revisionId);
    } finally { db.close(); }
    await persistence.search('synchronize');
    await work.initialize(); work.on('fault', error => { report.fault = detail(error); });
    await work.command({ commandId: randomUUID(), taskId, kind: 'start', model, goal: taskGoal });
    const deadline = Date.now() + 360_000;
    while (true) {
      const task = await persistence.work('task', taskId);
      if (task?.status === 'completed') { report.task = task; break; }
      if (task?.status === 'failed' || Date.now() > deadline) throw Error(`Task did not finish: ${task?.status}, ${task?.waitReason ?? ''}`);
      await delay(200);
    }
    const operations = await persistence.work('attempts', taskId), calls = (name: string) => operations.filter(operation => operation.adapter === name && operation.outcome === 'succeeded');
    const saved = JSON.parse(await readFile(join(workspace, 'qualification.json'), 'utf8'));
    assert.equal(saved.counter, 42); assert.equal(saved.skillMarker, skillMarker); assert.equal(saved.nativeMarker, nativeMarker);
    assert.equal(new Date(saved.nativeOccurredAt).toISOString(), old); assert.deepEqual(saved.externalHistory, history);
    assert.equal(await readFile(join(workspace, 'between.txt'), 'utf8'), 'plain-tool');
    const js = calls('javascript'); assert.ok(js.length >= 2); assert.ok(calls('javascript_poll').length);
    const initial = js[0]!.result as JavaScriptResult, reused = js[1]!.result as JavaScriptResult;
    assert.equal(initial.session.id, reused.session.id); assert.equal(reused.session.variablesRetained, true);
    assert.equal((js[0]!.request as Record<string, unknown>).yield_time_ms, 0);
    assert.match(String((js[0]!.request as Record<string, unknown>).code), /await/);
    const evidenceDb = new Database(join(directory, 'ada.sqlite'), { readonly: true });
    try {
      const observations = evidenceDb.prepare('SELECT value FROM operation_observation WHERE attempt_id=?').all(js[0]!.id) as { value: string }[];
      assert.ok(observations.some(row => { const value = JSON.parse(row.value); return value.result?.cell?.state === 'running'; }), 'Initial evaluation must genuinely yield.');
      const retained = evidenceDb.prepare('SELECT recorded_at FROM knowledge_revision WHERE revision_id=?').get(source.revisionId) as { recorded_at: string };
      assert.equal(retained.recorded_at, old);
    } finally { evidenceDb.close(); }
    const first = operations.indexOf(js[0]!), second = operations.indexOf(js[1]!);
    assert.ok(operations.slice(first + 1, second).some(operation => operation.adapter === 'write_file'), 'Ordinary file tool must run between live evaluations.');
    assert.ok(!calls('javascript_reset').length, 'Task must finish without manually resetting its idle session.');
    const catalog = calls('list_skills'); assert.ok(catalog.length); assert.ok(!JSON.stringify(catalog[0]!.result).includes(skillMarker));
    assert.ok(calls('read_skill').some(operation => (operation.request as Record<string, unknown>).path === 'SKILL.md'));
    assert.ok(calls('read_skill').some(operation => JSON.stringify(operation.result).includes(skillMarker)));
    // Knowledge reads are committed as context continuations, outside effect attempts.
    const proposals = calls('model').flatMap(operation => (operation.result as ModelAttempt).tools ?? []);
    assert.ok(proposals.some(tool => tool.name === 'search_knowledge' && tool.arguments.query === nativeQuery));
    assert.ok(proposals.some(tool => tool.name === 'inspect_knowledge' && tool.arguments.revisionId === source.revisionId));
    assert.ok(calls('model').every(operation => (operation.result as ModelAttempt).route?.configuration.effort === effort));
    const cleanupBegan = performance.now(), cleanupDeadline = Date.now() + 5_000;
    while (tools.javascriptTaskIds().includes(taskId) && Date.now() < cleanupDeadline) await delay(50);
    assert.ok(!tools.javascriptTaskIds().includes(taskId), 'Task completion must automatically release its idle worker.');
    assert.ok(await new WindowsProcess(resolve('dist/server/AdaJob.exe')).probeReleased(initial.session.id), 'Completed worker process must be released.');
    report.cleanupDurationMs = Math.round(performance.now() - cleanupBegan);
    report.saved = saved; report.nativeSource = { recordId: source.recordId, revisionId: source.revisionId, recordedAt: old, occurredAt: old }; report.pass = true;
  } catch (error) { report.pass = false; report.error = detail(error); }
  finally {
    await work.close(); await models.close(); report.durationMs = Math.round(performance.now() - began);
    report.operations = await persistence.work('attempts', taskId); report.costs = await persistence.costs(new Date(Date.now() - 3600_000).toISOString());
    await persistence.close();
  }
  return report;
}

async function calculatorCase(directory: string) {
  await mkdir(directory, { recursive: true }); const { persistence, models } = await configured(directory), commandId = randomUUID();
  const attempts = new Map<string, ModelAttempt>();
  const observed = { state: () => models.state(), contextWindow: (id: string) => models.contextWindow(id), contextLimits: (id: string) => models.contextLimits(id),
    attempt: async (id: string) => { const result = await models.attempt(id); if (result) attempts.set(id, result); return result; },
    invoke: async (request: ReturnType<typeof parseModelRequest>, signal?: AbortSignal) => { const result = await models.invoke(request, signal); attempts.set(result.id, result); return result; } };
  const interpreter = new ConversationInterpreter(persistence, observed, { refresh: async () => {} }), began = performance.now();
  const report: Record<string, unknown> = { directory, commandId };
  try {
    interpreter.on('fault', error => { report.fault = detail(error); });
    await persistence.accept({ version: 1, conversationId: 'main', commandId, content: calculatorInput }); interpreter.kick();
    let handling;
    while (performance.now() - began < 180_000) {
      handling = await persistence.interpretation('get', commandId);
      if (handling && !['pending', 'interpreting'].includes(handling.status)) break;
      await delay(100);
    }
    report.handling = handling; assert.equal(handling?.status, 'handled');
    const reply = handling.consequences.find(item => item.kind === 'reply'); assert.ok(reply?.kind === 'reply' && reply.view);
    const view = parseInteractiveDocument(reply.view), flatten = (nodes: InteractiveNode[]): InteractiveNode[] => nodes.flatMap(node => node.kind === 'group' ? flatten(node.children) : [node]);
    const nodes = flatten(view.nodes), metric = nodes.find(node => node.kind === 'metric'); assert.ok(metric?.kind === 'metric');
    assert.equal(evaluateInteractive(metric.value, view.state), 28);
    assert.ok(nodes.some(node => (node.kind === 'number' || node.kind === 'slider') && view.state[node.key] === 84), 'The initial total must be editable.');
    const people = nodes.find(node => (node.kind === 'number' || node.kind === 'slider') && view.state[node.key] === 3);
    assert.ok(people && (people.kind === 'number' || people.kind === 'slider')); assert.equal(evaluateInteractive(metric.value, { ...view.state, [people.key]: 7 }), 12);
    assert.equal((await persistence.snapshot()).tasks?.length ?? 0, 0);
    assert.ok([...attempts.values()].some(attempt => attempt.tools?.some(tool => tool.name === 'inspect_interface_contract')), 'Normal interpreter must discover the native contract.');
    assert.ok([...attempts.values()].every(attempt => attempt.model === model && attempt.route?.configuration.effort === effort));
    report.pass = true;
  } catch (error) { report.pass = false; report.error = detail(error); }
  finally {
    await interpreter.close(); await models.close(); report.durationMs = Math.round(performance.now() - began); report.attempts = [...attempts.values()]; await persistence.close();
  }
  return report;
}

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to qualify synthetic Ada task and native calculator through codex/gpt-6.1-sol low.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada native qualification ')), runId = randomUUID();
  const report: Record<string, unknown> = { runId, directory, model, effort, startedAt: new Date().toISOString(), results: [] };
  await mkdir('tmp/evaluations', { recursive: true }); const path = resolve('tmp/evaluations', `native-capabilities-${runId}.json`);
  const selected = process.argv.includes('--calculator-only') ? ['calculator'] : process.argv.includes('--task-only') ? ['task'] : ['task', 'calculator'];
  for (const name of selected) {
    const result = name === 'task' ? await taskCase(join(directory, name)) : await calculatorCase(join(directory, name));
    (report.results as unknown[]).push({ name, ...result }); await writeFile(path, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ name, pass: result.pass, durationMs: result.durationMs, error: result.error, path }));
    if (!result.pass) process.exitCode = 1;
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
