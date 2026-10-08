import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import { EnginePackages } from '../apps/server/src/self-change/engine-packages.ts';
import { processEnvironment } from '../apps/server/src/work/process.ts';
import goalTemplate from '../resources/prompts/tests/installed-self-change-evaluation.md';
import type { WorkSnapshot, TaskProgress } from '../packages/protocol/src/work.ts';

type Connection = { port: number; token: string; pid: number };
type FixtureSeed = Record<string, unknown> & { root: string; taskId: string; marker: string; placeholder: string; ownerNote: string };
class FixtureHttpError extends Error { constructor(readonly status: number) { super(`Fixture server returned HTTP ${status}.`); } }
async function main() {
  if (!process.argv.includes('--live')) throw new Error('Pass --live to run this isolated model-authored self-change.');
  const reportPath = resolve('artifacts/installed-live-change.json');
  const prior = process.argv.includes('--resume') ? JSON.parse(await readFile(reportPath, 'utf8')) as FixtureSeed : undefined;
  const packageRoot = resolve(process.argv.find(value => value.startsWith('--package='))?.slice(10) ?? 'release/Ada');
  const root: string = prior?.root ?? await mkdtemp(join(tmpdir(), 'Ada live installed change ')), data = join(root, 'owner'), app = join(data, 'app');
  assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada live installed change '));
  if (!prior) { await mkdir(app, { recursive: true }); await cp(packageRoot, app, { recursive: true }); }
  const installed = JSON.parse(await readFile(join(app, 'resources/server/runtime.json'), 'utf8'));
  const model = 'codex/gpt-6.1-sol';
  const codex = join(process.env.APPDATA!, 'npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin');
  const environment = { ...processEnvironment(), ADA_DATA_DIR: data, PATH: [join(process.env.SystemRoot ?? 'C:/Windows', 'System32'), join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0'), codex].join(';') };
  const node = join(app, 'resources/server/node.exe'), entry = join(app, 'resources/server/main.cjs');
  const child = spawn(node, [entry, data], { cwd: root, env: environment, windowsHide: true, stdio: 'ignore' });
  const state = new EngineState(data), taskId: string = prior?.taskId ?? randomUUID(), nonce = randomUUID().slice(0, 8), marker: string = prior?.marker ?? `ada-live-${nonce}`, placeholder: string = prior?.placeholder ?? `Message Ada live ${nonce}...`, ownerNote: string = prior?.ownerNote ?? `Retain owner evidence during live installed self-change ${nonce}.`;
  const report: Record<string, unknown> = prior ?? { root, data, taskId, model, marker, placeholder, ownerNote, package: packageRoot, installedBuild: installed.build,
    noSystemGitOrNpm: true, existingModelConnector: codex, modelInference: true, cleanWindowsVm: false, startedAt: new Date().toISOString() };
  await mkdir('artifacts', { recursive: true }); await writeFile(reportPath, JSON.stringify(report, null, 2));
  const connection = async (): Promise<Connection> => JSON.parse(await readFile(join(data, 'connection.json'), 'utf8'));
  const request = async <T = unknown>(path: string, body?: unknown): Promise<T> => {
    const target = await connection(), response = await fetch(`http://127.0.0.1:${target.port}${path}`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new FixtureHttpError(response.status); return response.json() as Promise<T>;
  };
  try {
    for (;;) { try { await request('/v1/health'); break; } catch { if (child.exitCode !== null) throw new Error('Fixture server exited before startup.'); await new Promise(resolve => setTimeout(resolve, 500)); } }
    const systemTools = await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/where.exe'), ['git', 'npm'], { env: environment, windowsHide: true }).then(() => true, () => false);
    assert.equal(systemTools, false);
    if (!prior) {
      await request('/v1/models/refresh', {});
      await request('/v1/models/configuration', { version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', effort: 'medium' }], embedding: null });
      await request('/v1/input', { version: 1, conversationId: 'main', commandId: randomUUID(), content: ownerNote });
      const goal = goalTemplate.replaceAll('__PLACEHOLDER__', placeholder).replaceAll('__MARKER__', marker).replaceAll('__OWNER_NOTE__', ownerNote);
      await request('/v1/tasks/command', { kind: 'start', commandId: randomUUID(), taskId, model, goal });
    }
    console.log(JSON.stringify({ phase: 'live-model-task-started', root, taskId, model, marker, reportPath }));
    let last = '';
    for (;;) {
      try {
        const snapshot = await request<WorkSnapshot>('/v1/tasks'), task = snapshot.tasks.find(value => value.id === taskId);
        if (!task) throw new Error('The isolated task disappeared.');
        const progress = await request<TaskProgress>(`/v1/tasks/progress?id=${taskId}`);
        const summary = JSON.stringify({ status: task.status, revision: task.revision, progress });
        if (summary !== last) { last = summary; console.log(JSON.stringify({ phase: 'task-progress', status: task.status, revision: task.revision, progress })); }
        if (task.status === 'completed' || task.status === 'failed' || task.status === 'stopped') {
          Object.assign(report, { endedAt: new Date().toISOString(), task, progress, health: await request('/v1/health'), selection: await state.selection(), handoffs: await state.handoffs(),
            retainedOwnerNote: JSON.stringify(await request('/v1/conversation')).includes(ownerNote), costs: await request(`/v1/models/costs?dayStart=${encodeURIComponent(new Date(Date.now() - 24 * 60 * 60_000).toISOString())}`) });
          await writeFile(reportPath, JSON.stringify(report, null, 2));
          assert.equal(task.status, 'completed', task.waitReason ?? JSON.stringify(task));
          assert.equal((report.health as { installedLiveAcceptance?: string }).installedLiveAcceptance, marker);
          assert.equal(report.retainedOwnerNote, true); assert.ok(report.selection); assert.ok((report.selection as { current?: unknown }).current);
          const selected = await state.selection(); assert.ok(selected?.current);
          const adopted = await new EnginePackages(data).verify(selected.current);
          const compiledRenderer = await readFile(join(adopted.root, 'resources/app/renderer/renderer.js'), 'utf8');
          assert.ok(compiledRenderer.includes(placeholder));
          Object.assign(report, { passed: true, nativeDesktopObserved: false, compiledAdoptedRendererObserved: true,
            sourceCommit: adopted.manifest.sourceCommit, sourceHash: adopted.manifest.sourceHash,
            author: 'Ada task through the real Codex connector. This runner supplied the goal and observed adoption; it did not author the evaluator or candidate edits.' });
          await writeFile(reportPath, JSON.stringify(report, null, 2));
          console.log(JSON.stringify({ phase: 'live-model-task-finished', passed: true, root, reportPath })); return;
        }
      } catch (error) {
        if (error instanceof assert.AssertionError || error instanceof FixtureHttpError && ![401, 403, 503].includes(error.status) || /disappeared/.test(String(error))) throw error;
        // During adoption the coordinator closes and republishes its authenticated connection.
      }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  } catch (error) { report.passed = false; report.error = error instanceof Error ? error.message : 'Live qualification failed.'; await writeFile(reportPath, JSON.stringify(report, null, 2)); throw error; }
  finally { await request('/v1/shutdown', { confirm: true }).catch(() => {}); child.kill(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Live qualification failed.'); process.exitCode = 1; });
