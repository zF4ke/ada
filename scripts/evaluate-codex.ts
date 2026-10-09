import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { launchCodex, CodexRpcError } from '../apps/server/src/codex/client.ts';
import { CodexSession } from '../apps/server/src/codex/session.ts';
import { requestedCodexModel } from '../apps/server/src/codex/discovery.ts';
import instructions from '../resources/prompts/tests/codex-conformance.md';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to test the managed Codex subscription on isolated synthetic input.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex conformance '));
  const client = await launchCodex(directory), session = new CodexSession(client), calls: { name: string; args: unknown }[] = [];
  let holding = false, reached: (() => void) | undefined, release: (() => void) | undefined;
  const report: Record<string, unknown> = { at: new Date().toISOString(), directory, requested: requestedCodexModel };
  const timeout = setTimeout(() => { void session.close(); }, 180_000);
  try {
    const started = await session.start(directory, instructions, [{ type: 'function', function: { name: 'ada_probe', description: 'Return a synthetic marker. Makes no filesystem or network changes.',
      parameters: { type: 'object', additionalProperties: false, properties: { value: { type: 'string' } }, required: ['value'] } } }], async (name, args) => { calls.push({ name, args }); if (holding) await new Promise<void>(resolve => { release = resolve; reached?.(); }); return { marker: 'ADA_DYNAMIC_TOOL_OK' }; });
    report.start = started;
    report.turn = await session.run('Call ada_probe with value "fixture". Then reply with the marker it returned.');
    holding = true;
    const pending = new Promise<void>(resolve => { reached = resolve; });
    const second = session.run('Call ada_probe with value \"interrupt-fixture\". Wait for its result.');
    await Promise.race([pending, second.then(() => { throw new Error('The turn completed without reaching the pending tool.'); })]);
    report.steering = await session.steer('This is a steering check. Do not start any additional tool call.');
    report.interrupt = await session.interrupt();
    report.interruptedTurn = await second;
    release?.();
    report.calls = calls;
    report.files = await readdir(directory);
    const state = await session.read() as { thread?: { turns?: { id: string; status: string }[] } };
    report.reconciledTurns = state.thread?.turns?.map(turn => ({ id: turn.id, status: turn.status }));
    await session.close();
    const replacement = await launchCodex(directory);
    try {
      const read = await replacement.request('thread/read', { threadId: started.threadId, includeTurns: true }) as { thread: { turns: { id: string; status: string }[] } };
      report.afterReconnect = read.thread.turns.map(turn => ({ id: turn.id, status: turn.status }));
    } finally { await replacement.close(); }
  } catch (error) { report.error = error instanceof Error ? error.message : 'Conformance failed.'; if (error instanceof CodexRpcError) report.protocolError = error.detail; process.exitCode = 1; }
  finally {
    clearTimeout(timeout); release?.(); await session.close();
    await mkdir('tmp/evaluations', { recursive: true });
    const path = resolve('tmp/evaluations', `codex-${randomUUID()}.json`); await writeFile(path, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2)); console.log(`Report: ${path}`);
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Conformance failed.'); process.exitCode = 1; });
