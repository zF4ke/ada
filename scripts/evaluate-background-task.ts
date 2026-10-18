import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import instructions from '../resources/prompts/tests/background-task.md';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live for one isolated native background task through Codex. No local model or owner application is used.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada live background ')), taskId = randomUUID(), model = 'codex/gpt-6.1-sol';
  const taskRoot = join(directory, 'workspaces', taskId); await mkdir(taskRoot, { recursive: true });
  const state = join(taskRoot, 'state.json'), executable = join(taskRoot, 'Fixture.exe'), marker = 'ADA_BACKGROUND_541';
  const budgets = { recordedAt: new Date().toISOString(), totalMs: 120000, maximumModelCalls: 8, exactText: marker, exactClicks: 1, ownerInputAllowed: false };
  await mkdir('artifacts/background-workspace', { recursive: true }); await writeFile('artifacts/background-workspace/live-budgets.json', JSON.stringify(budgets, null, 2));
  const source = join(taskRoot, 'Fixture.cs');
  await writeFile(source, `using System;using System.IO;using System.Drawing;using System.Windows.Forms;using System.Web.Script.Serialization;class Fixture:Form{TextBox field=new TextBox{Left=24,Top=30,Width=400,Height=40};Button button=new Button{Left=24,Top=100,Width=160,Height=40,Text="Click fixture"};int clicks=0;Fixture(string state){Text="Ada background acceptance";Width=560;Height=310;Controls.Add(field);Controls.Add(button);button.Click+=(s,e)=>{clicks++;button.Text="Clicked "+clicks;};var timer=new Timer{Interval=40};timer.Tick+=(s,e)=>{File.WriteAllText(state,new JavaScriptSerializer().Serialize(new{text=field.Text,clicks}));};timer.Start();}[STAThread]static void Main(string[]args){Application.Run(new Fixture(args[0]));}}`);
  await promisify(execFile)(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', `/out:${executable}`, source], { windowsHide: true });
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', effort: 'low' }], embedding: null });
  let modelCalls = 0, budgetExceeded = false;
  class FixtureModels extends ModelService {
    override invoke(input: unknown, signal?: AbortSignal) {
      if (modelCalls >= budgets.maximumModelCalls) { budgetExceeded = true; throw new Error('Fixture model-call budget exceeded.'); }
      modelCalls++;
      const request = parseModelRequest(input), allowed = new Set(['background_workspace', 'discover_tools', 'report_task_progress', 'finish_task']);
      return super.invoke({ ...request, tools: request.tools.filter(tool => allowed.has(tool.function.name)) }, signal);
    }
  }
  const models = new FixtureModels(persistence, directory), work = new WorkCoordinator(persistence, models, new LocalTools(directory));
  const report: Record<string, unknown> = { budgets, taskId, model, effort: 'low', directory, pass: false }, began = performance.now();
  try {
    await models.initialize(); await work.initialize();
    await work.command({ kind: 'start', commandId: randomUUID(), taskId, model, goal: `${instructions}\n\nFixture facts:\n${JSON.stringify({ executable, arguments: [state], cwd: taskRoot, marker })}` });
    let task;
    while (performance.now() - began < 180000) {
      task = await persistence.work('task', taskId);
      if (budgetExceeded || task && ['completed', 'failed', 'stopped'].includes(task.status)) break;
      await delay(100);
    }
    report.task = task;
    const observed = JSON.parse(await readFile(state, 'utf8')) as { text: string; clicks: number }; report.observed = observed;
    const operations = await persistence.work('attempts', taskId); report.operations = operations;
    report.elapsedMs = Math.round(performance.now() - began);
    report.modelCalls = modelCalls;
    report.pass = task?.status === 'completed' && observed.text === marker && observed.clicks === 1 && Number(report.elapsedMs) <= budgets.totalMs && modelCalls <= budgets.maximumModelCalls;
    report.costs = await persistence.costs(new Date(Date.now() - 60 * 60000).toISOString());
  } catch (error) { report.error = String(error); }
  finally {
    await work.close(); await models.close(); await persistence.close();
    await writeFile('artifacts/background-workspace/live-task.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ pass: report.pass, elapsedMs: report.elapsedMs, observed: report.observed, error: report.error, report: resolve('artifacts/background-workspace/live-task.json') }));
    if (!report.pass) process.exitCode = 1;
    if (!process.argv.includes('--keep')) await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
