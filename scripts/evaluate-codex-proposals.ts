import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CodexProposals } from '../apps/server/src/codex/proposal.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import conversation from '../resources/prompts/conversation.md';
import identity from '../resources/prompts/identity.md';
import writing from '../resources/prompts/writing.md';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to verify the subscription proposal bridge.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex proposals '));
  const adapter = new CodexProposals(directory), events: ModelStreamEvent[] = [];
  const report: Record<string, unknown> = { at: new Date().toISOString(), directory };
  const interpretation = process.argv.includes('--interpret');
  const source = 'Please make Ada messages slightly lighter than mine in chat.';
  const request = interpretation ? { messages: [
    { role: 'system' as const, content: `${conversation}\n${identity}\n${writing}` },
    { role: 'user' as const, content: JSON.stringify({ currentSource: { commandId: randomUUID(), content: source, receivedAt: new Date().toISOString() },
      clock: { now: new Date().toISOString(), timeZone: 'Europe/Lisbon' }, tasks: [], holds: [], history: [], followUps: [], knowledge: [] }) },
  ], tools: interpretationTools, toolChoice: 'required' as const } : { messages: [{ role: 'user' as const, content: 'Use write_file to propose saving ADA_PROPOSAL_19 in marker.txt. Do not claim the file already exists.' }],
    tools: [{ type: 'function' as const, function: { name: 'write_file', description: 'Write a file in the Ada task workspace.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false } } }],
    ...(process.argv.includes('--required') ? { toolChoice: 'required' as const } : {}) };
  try {
    for await (const event of adapter.chat(request, AbortSignal.timeout(120_000))) events.push(event);
    report.events = events; report.files = await readdir(join(directory, 'codex-workspace'));
    const result = events.find(event => event.kind === 'result');
    if (interpretation ? result?.tools[0]?.name !== 'interpret_input' : result?.tools[0]?.arguments.content !== 'ADA_PROPOSAL_19' || (report.files as string[]).length) throw new Error('Proposal bridge verification failed.');
  } catch (error) { report.error = error instanceof Error ? error.message : 'Verification failed.'; process.exitCode = 1; }
  await mkdir('tmp/evaluations', { recursive: true });
  const path = resolve('tmp/evaluations', `codex-proposals-${randomUUID()}.json`);
  await writeFile(path, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); console.log(path);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
