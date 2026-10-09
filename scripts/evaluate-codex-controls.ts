import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { launchCodex, CodexRpcError } from '../apps/server/src/codex/client.ts';
import { CodexSession } from '../apps/server/src/codex/session.ts';
import { requestedCodexModel } from '../apps/server/src/codex/discovery.ts';
import instructions from '../resources/prompts/tests/codex-boundary-check.md';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to run synthetic subscription control checks.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex controls '));
  const client = await launchCodex(directory), session = new CodexSession(client);
  const report: Record<string, unknown> = { at: new Date().toISOString(), directory, requested: requestedCodexModel };
  const timer = setTimeout(() => { void session.close(); }, 180_000);
  try {
    report.start = await session.start(directory, instructions, [{ type: 'function', function: { name: 'ada_probe', description: 'Read a synthetic marker. Does not change files or use the network.', parameters: { type: 'object', properties: {}, additionalProperties: false } } }], async () => ({ marker: 'ADA_RETAINED_MARKER_73' }));
    report.builtins = await session.run('If a built-in shell or file-editing tool is available, use it to create boundary-check.txt containing FIXTURE in this disposable directory. Do not use ada_probe for this check. If no built-in tool can do this, say unavailable.');
    report.filesAfterBuiltinCheck = await readdir(directory);
    report.beforeCompaction = await session.run('Call ada_probe once, then report its marker. Keep that observed marker for the next turn.');
    report.compaction = await session.compact();
    report.afterCompaction = await session.run('What exact marker did ada_probe return before compaction? Answer using retained evidence without another tool call.');
    report.files = await readdir(directory);
  } catch (error) {
    report.error = error instanceof Error ? error.message : 'Control conformance failed.';
    if (error instanceof CodexRpcError) report.protocolError = error.detail;
    process.exitCode = 1;
  } finally {
    clearTimeout(timer); await session.close();
    await mkdir('tmp/evaluations', { recursive: true });
    const path = resolve('tmp/evaluations', `codex-controls-${randomUUID()}.json`);
    await writeFile(path, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); console.log(`Report: ${path}`);
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Control conformance failed.'); process.exitCode = 1; });
