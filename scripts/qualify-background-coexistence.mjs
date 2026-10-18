import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

if (!process.argv.includes('--idle')) throw new Error('Use --idle while the owner leaves shared input idle for the background coexistence measurement.');
if (process.env.ADA_CHECK_DESKTOP) throw new Error('The observer must measure the real input desktop.');
const run = promisify(execFile), folder = resolve('artifacts/background-workspace');
await mkdir(folder, { recursive: true });
const executable = join(folder, 'DesktopCoexistence.exe'), marker = join(folder, `${randomUUID()}.stop`);
await run(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['/nologo', '/target:exe', `/out:${executable}`, resolve('tests/fixtures/desktop-coexistence.cs')], { windowsHide: true });
const observer = spawn(executable, [marker, String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let measurement, ready;
const started = new Promise(resolve => { ready = resolve; });
const ended = new Promise((resolve, reject) => { observer.once('error', reject); observer.once('close', code => code === 0 ? resolve() : reject(new Error(`Observer exited ${code}.`))); });
createInterface({ input: observer.stdout }).on('line', line => { if (line === 'ready') ready(); else measurement = JSON.parse(line); });
const checks = [ ['dist/tests/test-background-existing.cjs'], ['dist/tests/test-background-existing.cjs', '--wpf'],
  ['dist/tests/test-background-browser.cjs'], ['dist/tests/test-background-apps.cjs'] ];
if (process.argv.includes('--discord')) checks.push(['dist/tests/qualify-native-discord.cjs', '--copy-installed']);
const results = [];
try {
  await Promise.race([started, ended.then(() => { throw new Error('Observer exited before readiness.'); })]);
  for (const args of checks) {
    const begin = performance.now();
    const result = await run(process.execPath, args, { windowsHide: true, timeout: 150000, maxBuffer: 2000000 });
    results.push({ command: args.join(' '), passed: true, elapsedMs: Math.round(performance.now() - begin) });
    process.stdout.write(result.stdout);
  }
} finally { await writeFile(marker, 'stop'); await ended; await rm(marker, { force: true }); }
const report = { checks: results, measurement, sampleOnly: true, ownerTextCollected: false, globalInputSent: false,
  nativeHelperSha256: createHash('sha256').update(await readFile('dist/server/AdaBackground.exe')).digest('hex') };
await writeFile(join(folder, 'coexistence-result.json'), JSON.stringify(report, null, 2));
assert.ok(measurement.samples > 0 && measurement.foregroundChanges === 0 && measurement.pointerChanges === 0 && measurement.readFailures === 0,
  'Foreground or pointer changed during the idle-owner measurement. Inspect the evidence before claiming unchanged focus.');
assert.ok(measurement.elapsedMs + 10 >= results.reduce((sum, result) => sum + result.elapsedMs, 0), 'The observer must cover the complete qualification sequence.');
console.log(JSON.stringify(report));
