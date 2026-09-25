import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CodexProposals } from '../apps/server/src/codex/proposal.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to verify the subscription proposal bridge.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex proposals '));
  const adapter = new CodexProposals(directory), events: ModelStreamEvent[] = [];
  const report: Record<string, unknown> = { at: new Date().toISOString(), directory };
  try {
    for await (const event of adapter.chat({ messages: [{ role: 'user', content: 'Use write_file to propose saving ADA_PROPOSAL_19 in marker.txt. Do not claim the file already exists.' }],
      tools: [{ type: 'function', function: { name: 'write_file', description: 'Write a file in the Ada task workspace.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false } } }],
    }, AbortSignal.timeout(120_000))) events.push(event);
    report.events = events; report.files = await readdir(join(directory, 'codex-workspace'));
    const result = events.find(event => event.kind === 'result');
    if (result?.tools[0]?.arguments.content !== 'ADA_PROPOSAL_19' || (report.files as string[]).length) throw new Error('Proposal bridge verification failed.');
  } catch (error) { report.error = error instanceof Error ? error.message : 'Verification failed.'; process.exitCode = 1; }
  await mkdir('tmp/evaluations', { recursive: true });
  const path = resolve('tmp/evaluations', `codex-proposals-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); console.log(path);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
