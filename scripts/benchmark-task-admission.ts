import { openDatabase } from '../apps/server/src/security/database.ts';
import { WorkStore } from '../apps/server/src/work/store.ts';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

async function main() {
  const argument = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
  const directory = argument('--data-dir'), task = argument('--task'), output = argument('--output');
  if (!directory || !task || !output) throw new Error('Supply --data-dir, --task and --output. This benchmark only reads the selected task.');
  const db = openDatabase(join(directory, 'ada.sqlite'), { readonly: true, fileMustExist: true });
  db.pragma('query_only=ON');
  try {
    const store = new WorkStore(db, () => { throw new Error('Read-only benchmark'); });
    let began = performance.now();
    const historicalAttempts = store.attempts(task).length, legacyHydrationMs = performance.now() - began;
    const checks = [];
    for (let i = 0; i < 3; i++) {
      began = performance.now();
      const active = store.hasActiveOperations(task), live = store.liveTaskEffects(task).length;
      checks.push({ elapsedMs: performance.now() - began, active, live });
    }
    const report = { at: new Date().toISOString(), node: process.version, historicalAttempts, legacyHydrationMs, metadataChecks: checks,
      limits: 'One read-only task on this workstation, legacy hydration first and metadata checks afterward. Warm-cache order and dataset size limit comparisons. This measures database checks, not end-to-end task or model latency.' };
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally { db.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Read-only benchmark failed.'); process.exitCode = 1; });
