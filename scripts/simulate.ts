import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { simulate, type SimulationResult } from './simulation/runner.ts';
import { scenarios } from './simulation/scenarios.ts';
import { simulateConversation } from './simulation/live.ts';
declare const __ADA_BUILD__: { version: string; commit: string; sourceHash: string; node: string };

async function main() {
  const option = (name: string) => { const index = process.argv.indexOf(name); if (index === -1) return undefined; const value = process.argv[index + 1]; if (!value || value.startsWith('--')) throw new Error(`Pass a value after ${name}.`); return value; };
  if (process.argv.includes('--live')) {
    const model = option('--model'); if (!model) throw new Error('Choose the exact owner-enabled model route with --model.');
    const history = Number(option('--history') ?? 20), repetitions = Number(option('--repeat') ?? 1), seed = Number(option('--seed') ?? 73), timeoutMs = Number(option('--timeout-ms') ?? 180000), concurrency = Number(option('--concurrency') ?? 1);
    if (![history, repetitions, seed, timeoutMs, concurrency].every(Number.isSafeInteger) || history < 0 || history > 100000 || repetitions < 1 || repetitions > 100 || timeoutMs < 1000 || timeoutMs > 600000 || concurrency < 1 || concurrency > 4) throw new Error('Invalid live simulation parameters.');
    const directory = resolve('tmp/simulations', randomUUID()); await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'environment.json'), JSON.stringify({ build: __ADA_BUILD__, platform: process.platform, architecture: process.arch, mode: 'live', model, seed, history, repetitions }, null, 2));
    const results = await simulateConversation(directory, { model, seed, history, repetitions, selected: option('--case'), timeoutMs, concurrency });
    console.log(JSON.stringify({ directory, pass: results.every(result => result.pass), cases: results.length }));
    if (results.some(result => !result.pass)) process.exitCode = 1;
    return;
  }
  const size = option('--history'), sizes = size === undefined ? process.argv.includes('--long') ? [100, 1000, 10000] : [20] : [Number(size)];
  const selected = option('--case'), cases = selected ? scenarios.filter(scenario => scenario.id === selected) : scenarios;
  if (!cases.length || sizes.some(value => !Number.isSafeInteger(value) || value < 0 || value > 100_000)) throw new Error('Choose a known case and a history length from 0 to 100000.');
  const seed = Number(option('--seed') ?? 73); if (!Number.isSafeInteger(seed)) throw new Error('Use an integer seed.');
  const directory = resolve('tmp/simulations', randomUUID()); await mkdir(directory, { recursive: true });
  const comparisonIndex = process.argv.indexOf('--compare');
  let baseline: SimulationResult[] | undefined;
  if (comparisonIndex !== -1) {
    const path = process.argv[comparisonIndex + 1]; if (!path) throw new Error('Pass a prior results.json after --compare.');
    const value: unknown = JSON.parse(await readFile(resolve(path), 'utf8'));
    if (!Array.isArray(value) || value.some(item => !item || typeof item.scenario !== 'string' || typeof item.initialHash !== 'string' || typeof item.pass !== 'boolean' || typeof item.elapsedMs !== 'number')) throw new Error('Invalid simulation baseline.');
    baseline = value;
  }
  await writeFile(join(directory, 'environment.json'), JSON.stringify({ build: __ADA_BUILD__, platform: process.platform, architecture: process.arch, model: 'recorded', index: 'lexical-hybrid-v1', evaluator: 'history-oracles-v1', mode: 'deterministic', seed, sizes }, null, 2));
  const results: SimulationResult[] = [];
  for (const size of sizes) for (const scenario of cases) {
    const result = await simulate(join(directory, `${scenario.id}-${size}`), scenario.id, size, seed); results.push(result);
    console.log(JSON.stringify({ scenario: scenario.id, history: size, pass: result.pass, elapsedMs: Math.round(result.elapsedMs), error: result.error }));
    if (!result.pass) {
      // Keep the original trace. Reduce only background history, preserving the authored critical schedule.
      let smallest = size;
      for (let candidate = Math.floor(size / 2); candidate >= 0; candidate = candidate ? Math.floor(candidate / 2) : -1) {
        const reduced = await simulate(join(directory, `${scenario.id}-${size}-reduced-${candidate}`), scenario.id, candidate, seed);
        if (reduced.pass) break; smallest = candidate;
      }
      await writeFile(join(result.directory, 'minimization.json'), JSON.stringify({ method: 'background-history reduction; critical schedule retained', smallestReproducedHistory: smallest }));
    }
  }
  await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2));
  const rows = results.map(result => `| [${result.scenario}](${result.scenario}-${result.historyLength}/result.json) | ${result.historyLength} | ${result.pass ? 'Pass' : 'FAIL'} | ${result.events} | ${result.effects} | ${(result.elapsedMs / 1000).toFixed(2)} |`).join('\n');
  await writeFile(join(directory, 'report.md'), `# Ada history simulation\n\nBuild ${__ADA_BUILD__.commit}, source ${__ADA_BUILD__.sourceHash}. Seed ${seed}.\n\nDeterministic schedules use actual storage, retrieval, context admission, and task recovery. The external world is a recorded adapter. These cases do not measure language-model judgment, embedding quality, or native UI behavior. No owner data or model account is used.\n\n| Scenario | Background inputs | Outcome | Events | Effects | Seconds |\n| --- | ---: | --- | ---: | ---: | ---: |\n${rows}\n\nEach case retains its authored criteria, database, initial state, exact trace, independent world, and outcome. Failure reduction changes only background history, so it does not claim a globally minimal trace.\n`);
  if (baseline) {
    const comparison = results.map(result => {
      const prior = baseline.find(item => item.scenario === result.scenario && item.historyLength === result.historyLength && item.seed === result.seed);
      const comparable = prior?.initialHash === result.initialHash;
      return { scenario: result.scenario, historyLength: result.historyLength, comparable, baselinePass: prior?.pass ?? null, candidatePass: result.pass,
        outcome: !comparable ? 'Different initial state or criteria' : prior!.pass && !result.pass ? 'REGRESSION' : !prior!.pass && result.pass ? 'Improved' : 'Unchanged',
        baselineMs: prior?.elapsedMs ?? null, candidateMs: result.elapsedMs };
    });
    const missing = baseline.filter(prior => !results.some(result => result.scenario === prior.scenario && result.historyLength === prior.historyLength && result.seed === prior.seed));
    await writeFile(join(directory, 'comparison.json'), JSON.stringify({ cases: comparison, missingCandidateCases: missing.map(item => ({ scenario: item.scenario, historyLength: item.historyLength, seed: item.seed })) }, null, 2));
    await writeFile(join(directory, 'comparison.md'), `# Baseline comparison\n\nEach timing is a single local run, not a statistical performance conclusion. Cases with different initial state or criteria are not scored as improvements.\n\n| Scenario | History | Outcome | Baseline ms | Candidate ms |\n| --- | ---: | --- | ---: | ---: |\n${comparison.map(item => `| ${item.scenario} | ${item.historyLength} | ${item.outcome} | ${item.baselineMs?.toFixed(0) ?? 'Unavailable'} | ${item.candidateMs.toFixed(0)} |`).join('\n')}\n${missing.map(item => `| ${item.scenario} | ${item.historyLength} | Missing candidate case | ${item.elapsedMs.toFixed(0)} | Unavailable |`).join('\n')}\n`);
  }
  console.log(JSON.stringify({ directory, pass: results.every(result => result.pass), cases: results.length }));
  if (results.some(result => !result.pass)) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
