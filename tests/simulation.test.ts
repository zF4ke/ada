import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { simulate } from '../scripts/simulation/runner.ts';
import { scenarios } from '../scripts/simulation/scenarios.ts';

test('seeded simulations reproduce exact evidence and effects and restore process clock and identities', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada simulation test ')), originalUUID = crypto.randomUUID, originalDate = Date;
  try {
    for (const scenario of scenarios) {
      const first = await simulate(join(directory, `${scenario.id}-first`), scenario.id, 8, 73);
      const second = await simulate(join(directory, `${scenario.id}-second`), scenario.id, 8, 73);
      assert.equal(first.pass, true, first.error); assert.equal(second.pass, true, second.error);
      assert.equal(first.initialHash, second.initialHash); assert.equal(first.traceHash, second.traceHash, scenario.id);
      assert.equal(await readFile(join(first.directory, 'world.json'), 'utf8'), await readFile(join(second.directory, 'world.json'), 'utf8'));
      assert.equal(crypto.randomUUID, originalUUID); assert.equal(Date, originalDate);
    }
    const changed = await simulate(join(directory, 'changed-seed'), 'receipt-replay', 8, 74);
    const original = JSON.parse(await readFile(join(directory, 'receipt-replay-first/result.json'), 'utf8'));
    assert.notEqual(changed.initialHash, original.initialHash); assert.notEqual(changed.traceHash, original.traceHash);
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada simulation test '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
