import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Persistence } from '../../apps/server/src/persistence.ts';
import { LocalTools } from '../../apps/server/src/work/tools.ts';
import { ToolkitPrograms } from '../../apps/server/src/toolkit/programs.ts';
import type { ToolkitManifest } from '../../packages/protocol/src/toolkit.ts';

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error('A fixture data directory is required.');
  let input = ''; for await (const chunk of process.stdin) input += chunk;
  const { manifest, program } = JSON.parse(input) as { manifest: ToolkitManifest; program: string };
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const taskId = randomUUID(), tools = new LocalTools(directory), signal = new AbortController().signal;
  try {
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Exercise interrupted private toolkit ownership.', model: 'fixture' });
    const claim = (await persistence.work('claim', []))!, files = tools.workspace(taskId); await files.initialize();
    await files.write(manifest.entry, program, null, signal); await files.write('manifest.json', JSON.stringify(manifest), null, signal);
    const admit = async (name: string, args: Record<string, unknown>) => (await persistence.work('admit', claim,
      { id: randomUUID(), effectKey: randomUUID(), adapter: name, request: args, resources: await tools.prepare(taskId, name, args) }, randomUUID())).attempt;
    const register = { manifestPath: 'manifest.json', expectedRevision: null }, registered = await admit('register_toolkit', register);
    const result = await tools.toolkit(persistence, claim, registered.id, 'register_toolkit', register, signal);
    if (result.outcome !== 'succeeded') throw new Error('The fixture toolkit could not be registered.');
    const state = (await persistence.toolkit('state', manifest.id))!, release = (await persistence.toolkit('release', state.releaseId))!;
    const args = { application: manifest.id, releaseId: state.releaseId, expectedRevision: state.revision, action: 'add', input: { amount: 11 } }, attempt = await admit('toolkit_action', args);
    let copied = '';
    const programs = new ToolkitPrograms(directory, { run: async (request, _signal, authorize) => {
      copied = request.cwd; await authorize();
      return { outcome: 'uncertain', started: true, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
    } });
    await programs.execute(persistence, claim, attempt.id, 'toolkit_action', args, signal);
    console.log(JSON.stringify({ taskId, attemptId: attempt.id, recordId: release.recordId, copied, pid: process.pid }));
  } finally { await tools.close(); await persistence.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Fixture preparation failed.'); process.exitCode = 1; });
