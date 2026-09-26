import { EngineHandoffWorker } from './self-change/engine-handoff.ts';
import { EngineState } from './self-change/engine-state.ts';
const directory = process.argv[2], id = process.argv[3];
if (!directory || !id) throw new Error('An engine handoff identity and data directory are required.');
new EngineHandoffWorker(directory).run(id).catch(async error => {
  // A duplicate launcher did not own this handoff and cannot mark it failed.
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return;
  const message = error instanceof Error ? error.message : 'Engine handoff needs recovery.';
  const state = new EngineState(directory); await state.write(state.path(id, 'recovery-required.json'), { error: message, at: new Date().toISOString() });
  console.error(message); process.exitCode = 1;
});
