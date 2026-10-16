import { createServer } from 'node:net';
import { readFile, mkdtemp, copyFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as vector from 'sqlite-vec';
import { ownershipName } from './self-change/engine-handoff.ts';
import { SchemaMigrations } from './self-change/schema-migrations.ts';
import { processEnvironment } from './work/process.ts';
import { requireStorageProtectionFile } from '../../../packages/security/src/capability.ts';

async function main() {
  const [directory, planPath, direction, handoff, mode, settings] = process.argv.slice(2);
  if (!directory || !planPath || !handoff || !settings || !['forward', 'reverse'].includes(direction ?? '') || !['apply', 'ensure', 'evaluate'].includes(mode ?? '')) throw new Error('Invalid schema worker request.');
  const options = JSON.parse(settings) as { lower: string; higher: string; fromSchema?: string; toSchema?: string };
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  const probe = async (path: string, schema: number) => {
    const root = schema === plan.from ? options.lower : options.higher;
    await requireStorageProtectionFile(directory, join(root, 'resources/server/runtime.json'));
    const isolated = await mkdtemp(join(dirname(path), 'Ada migrated runtime probe '));
    try {
      await copyFile(path, join(isolated, 'ada.sqlite'));
      const result = await promisify(execFile)(join(root, 'resources/server/node.exe'), [join(root, 'resources/server/engine-probe.cjs'), 'node', isolated],
        { cwd: root, windowsHide: true, env: processEnvironment(), timeout: 60_000, maxBuffer: 1_000_000 });
      const evidence = JSON.parse(result.stdout);
      if (evidence.existingDatabase !== true || evidence.schema !== schema || evidence.nativeStorage !== true) throw new Error('The runtime did not verify the migrated database.');
    } finally { await rm(isolated, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  };
  const expected = options.fromSchema && options.toSchema ? { fromSchema: options.fromSchema, toSchema: options.toSchema } : undefined;
  if (mode !== 'evaluate' && !expected) throw new Error('Missing evaluated schema identities.');
  const runner = new SchemaMigrations(plan, db => vector.load(db), expected, probe);
  if (mode === 'evaluate') {
    const result = await runner.evaluate(directory, direction as 'forward' | 'reverse');
    console.log(JSON.stringify({ migration: result.migration, direction, fromSchema: direction === 'forward' ? result.source.schema : result.target.schema,
      toSchema: direction === 'forward' ? result.target.schema : result.source.schema })); return;
  }
  const lock = createServer(socket => socket.destroy());
  await new Promise<void>((resolve, reject) => { lock.once('error', reject); void ownershipName(directory, 'coordinator').then(name => lock.listen(name, resolve), reject); });
  try {
    const result = await runner.ensure(join(directory, 'ada.sqlite'), direction as 'forward' | 'reverse', handoff, mode === 'ensure');
    console.log(JSON.stringify(result));
  } finally { await new Promise<void>(resolve => lock.close(() => resolve())); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Database migration failed.'); process.exitCode = 1; });
