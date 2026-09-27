import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceCheckout } from '../apps/server/src/self-change/source-checkout.ts';

test('self-change contract finds a configured source checkout beside an empty task workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-source-checkout-'));
  try {
    const source = join(directory, 'checkout');
    await mkdir(join(source, '.git'), { recursive: true });
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'ada' }));
    await writeFile(join(directory, 'source-checkout.json'), `\uFEFF${JSON.stringify({ path: source })}`);
    assert.equal(await sourceCheckout(directory, {}, join(directory, 'empty')), source);
    assert.equal(await sourceCheckout(directory, { ADA_SOURCE_REPOSITORY: join(directory, 'missing') }, join(directory, 'empty')), source);
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'unrelated' }));
    assert.equal(await sourceCheckout(directory, {}, join(directory, 'empty')), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
