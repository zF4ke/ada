import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { waitForModelAttempt } from '../apps/server/src/models/wait.ts';
import instructions from '../resources/prompts/tests/conversational-voice.md';
import writing from '../resources/prompts/writing.md';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Add --live to compare synthetic voice samples through the Codex subscription route. No local model or account messaging is used.'); return; }
  const refIndex = process.argv.indexOf('--baseline');
  const baselineRef = refIndex < 0 ? 'v0.11.0' : process.argv[refIndex + 1];
  if (!baselineRef || !/^[A-Za-z0-9._/-]+$/.test(baselineRef)) throw new Error('Supply a Git baseline ref.');
  const baseline = execFileSync('git', ['show', `${baselineRef}:resources/prompts/writing.md`], { encoding: 'utf8', windowsHide: true });
  const cases = JSON.parse(await readFile('tests/fixtures/conversational-voice.json', 'utf8')) as { id: string; context: string; review: string }[];
  const directory = await mkdtemp(join(tmpdir(), 'Ada voice evaluation '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const model = 'codex/gpt-6.1-sol';
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', effort: 'low' }], embedding: null });
  const models = new ModelService(persistence, directory);
  const results = [];
  try {
    await models.initialize();
    for (const [label, guidance] of [['baseline', baseline], ['candidate', writing]]) {
      const began = performance.now();
      const signal = AbortSignal.timeout(180_000);
      let attempt = await models.invoke({ id: randomUUID(), sessionId: randomUUID(), model, toolChoice: 'required',
        messages: [{ role: 'system', content: `${guidance}\n${instructions}` }, { role: 'user', content: JSON.stringify(cases.map(({ id, context }) => ({ id, context }))) }],
        tools: [{ type: 'function', function: { name: 'record_voice_samples', description: 'Return synthetic writing samples for review. This function sends no messages.',
          parameters: { type: 'object', additionalProperties: false, required: ['samples'], properties: { samples: { type: 'array', minItems: cases.length, maxItems: cases.length,
            items: { type: 'object', additionalProperties: false, required: ['id', 'text'], properties: { id: { type: 'string', enum: cases.map(item => item.id) }, text: { type: ['string', 'null'] } } } } } } } }] }, signal);
      attempt = await waitForModelAttempt(models, attempt, signal);
      if (attempt.status !== 'complete' || attempt.tools?.length !== 1 || attempt.tools[0]?.name !== 'record_voice_samples') throw new Error(`${label} evaluation did not return the requested samples: ${attempt.status}`);
      const samples = attempt.tools[0].arguments.samples as { id: string; text: string | null }[];
      if (new Set(samples.map(item => item.id)).size !== cases.length || samples.some(item => !cases.some(expected => expected.id === item.id))) throw new Error('Voice sample identities are incomplete or duplicated.');
      results.push({ label, elapsedMs: performance.now() - began, usage: attempt.usage, samples });
    }
    await mkdir('artifacts/voice', { recursive: true });
    const output = resolve('artifacts/voice/comparison-2026-10-17.json');
    await writeFile(output, JSON.stringify({ at: new Date().toISOString(), model, baselineRef, directory, cases, results,
      limits: 'Two fresh subscription calls, eight independent synthetic cases per call. This is a small inspectable sample, not a blind multi-turn study or proof of owner preference. No judge model, local inference or outgoing account message.' }, null, 2));
    console.log(JSON.stringify({ output, calls: results.length, cases: cases.length }));
  } finally { await models.close(); await persistence.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Voice evaluation failed.'); process.exitCode = 1; });
