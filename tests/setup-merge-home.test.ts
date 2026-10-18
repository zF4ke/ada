import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { prepareSetupMergeHome } from '../apps/server/src/setup-merge-home.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { createDataKey } from '../packages/security/src/data-key.ts';

test('Setup merge copies model preferences to an encrypted home without copying owner notes or migrating the owner database', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada merge home '));
  try {
    const owner = join(root, 'owner'), home = join(root, 'merge');
    await mkdir(owner);
    const ownerKey = await createDataKey(owner); ownerKey.fill(0);
    const original = new Persistence(join(owner, 'ada.sqlite'));
    const configuration = defaultConfiguration();
    await original.ready; await original.saveModelConfiguration(configuration); await original.close();
    const credential = randomBytes(64);
    await writeFile(join(owner, 'openrouter.key.dpapi'), credential);
    await writeFile(join(owner, 'notes.txt'), 'private owner history');
    const before = await readFile(join(owner, 'ada.sqlite'));
    await prepareSetupMergeHome(owner, home);
    assert.deepEqual(await readFile(join(owner, 'ada.sqlite')), before);
    assert.deepEqual(await readFile(join(home, 'openrouter.key.dpapi')), credential);
    assert.notEqual((await readFile(join(home, 'ada.sqlite'))).subarray(0, 16).toString(), 'SQLite format 3\0');
    await assert.rejects(readFile(join(home, 'notes.txt')), { code: 'ENOENT' });
    const copy = new Persistence(join(home, 'ada.sqlite'));
    try { await copy.ready; assert.deepEqual(await copy.modelConfiguration(), configuration); }
    finally { await copy.close(); }
    await prepareSetupMergeHome(owner, home);
    assert.deepEqual(await readFile(join(owner, 'ada.sqlite')), before);
  } finally { await rm(root, { recursive: true, force: true }); }
});
