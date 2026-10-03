import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { LocalModels, validateLocalConfiguration } from '../apps/server/src/models/local.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

const argument = (name: string, fallback: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const configuration = validateLocalConfiguration({ baseUrl: argument('url', 'http://127.0.0.1:1234/v1'), model: argument('model', ''),
  contextLength: Number(argument('context', '8192')), maxOutputTokens: Number(argument('output', '2048')), images: false });
const reportPath = argument('report', 'artifacts/local-model-qualification.json');
const adapter = new LocalModels();
const tools = [{ type: 'function' as const, function: { name: 'read_canary', description: 'Read the synthetic qualification note by its exact ID.',
  parameters: { type: 'object', properties: { id: { type: 'string', const: 'qualification-note' } }, required: ['id'], additionalProperties: false } } }];
const trials: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { observedAt: new Date().toISOString(), configuration, scope: 'Synthetic native tool proposal and result continuation. No host tool or owner task runs.', trials };
async function call(messages: ChatMessage[], requireTool = false) {
  const started = performance.now(), events: ModelStreamEvent[] = []; let firstTextMs: number | null = null;
  for await (const event of adapter.chat(configuration, { messages, tools: requireTool ? tools : undefined, ...(requireTool ? { toolChoice: 'required' as const } : {}) }, AbortSignal.timeout(180000))) {
    if (event.kind === 'text' && firstTextMs === null) firstTextMs = performance.now() - started;
    events.push(event);
  }
  const result = events.find(event => event.kind === 'result'); assert.equal(result?.kind, 'result');
  if (result?.kind !== 'result') throw new Error('No complete result');
  return { result, elapsedMs: Math.round(performance.now() - started), firstTextMs,
    usage: events.filter(event => event.kind === 'usage').map(event => event.usage) };
}
async function main() {
try {
  report.discoveredModels = await adapter.discover(configuration.baseUrl);
  for (let trial = 0; trial < Number(argument('trials', '3')); trial++) {
    const nonce = randomUUID();
    const messages: ChatMessage[] = [{ role: 'system', content: 'Use the offered function to read the qualification note. After the result arrives, reply with only its canary value. Do not invent it.' },
      { role: 'user', content: 'Read qualification-note using read_canary, then tell me its canary.' }];
    const proposed = await call(messages, true);
    assert.equal(proposed.result.status, 'complete'); assert.deepEqual(proposed.result.tools.map(tool => ({ name: tool.name, arguments: tool.arguments })), [{ name: 'read_canary', arguments: { id: 'qualification-note' } }]);
    const reply = await call([...messages, proposed.result.continuation as ChatMessage, { role: 'tool', tool_call_id: proposed.result.tools[0]!.id, content: JSON.stringify({ canary: nonce }) }]);
    assert.equal(reply.result.status, 'complete'); assert.equal(reply.result.continuation.content, nonce);
    trials.push({ trial: trial + 1, passed: true, proposalMs: proposed.elapsedMs, continuationMs: reply.elapsedMs, firstTextMs: reply.firstTextMs, proposalUsage: proposed.usage, continuationUsage: reply.usage });
    console.log(`Trial ${trial + 1} passed. Proposal ${proposed.elapsedMs} ms, continuation ${reply.elapsedMs} ms.`);
  }
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 100);
  try {
    await assert.rejects(async () => { for await (const event of adapter.chat(configuration, { messages: [{ role: 'user', content: 'Count from 1 to 10000, one number per line.' }] }, controller.signal)) assert.notEqual(event.kind, 'result'); });
    report.cancelledWithoutAcceptedResult = true;
  } finally { clearTimeout(timer); }
  report.passed = true;
} catch (error) { report.passed = false; report.error = error instanceof Error ? error.message : String(error); process.exitCode = 1; console.error(report.error); }
finally { await mkdir(dirname(reportPath), { recursive: true }); await writeFile(reportPath, JSON.stringify(report, null, 2)); console.log(`Report saved to ${reportPath}`); }

}
void main();
