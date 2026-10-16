import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { prepareDataProtection, activateDataProtection } from '../apps/server/src/security/data-protection.ts';
import { forgetDataKey } from '../packages/security/src/data-key.ts';
import { writeInstallation, defaultInstallation } from '../apps/desktop/src/installation.ts';
import { runHomeTransferWorker } from '../apps/desktop/src/home-transfer-worker.ts';

test('standalone home worker receives an encrypted migration password over stdin and imports without exposing it', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada private home worker ')), source = join(root, 'source'), target = join(root, 'target'), output = join(root, 'output');
  const password = 'private worker fixture master password';
  for (const path of [source, target, output]) await mkdir(path);
  for (const path of [source, target]) await writeInstallation(path, { ...defaultInstallation, serverPaused: true });
  const persistence = new Persistence(join(source, 'ada.sqlite')); await persistence.ready;
  const note = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Private worker migration evidence.' } }); await persistence.close();
  try {
    await prepareDataProtection(source, password); await activateDataProtection(source);
    const packaged = process.env.ADA_TEST_PACKAGE_DIR;
    const node = packaged ? join(packaged, 'resources/server/node.exe') : process.execPath;
    const worker = packaged ? join(packaged, 'resources/server/home-worker.cjs') : join(__dirname, '..', 'server', 'home-worker.cjs');
    const exported = await runHomeTransferWorker(node, [worker, source, 'export', output], password);
    assert.equal(exported.includes(password), false);
    const bundle = (JSON.parse(exported) as { bundle: string }).bundle;
    await assert.rejects(runHomeTransferWorker(node, [worker, target, 'import', bundle], 'wrong private worker password'), error => error instanceof Error && /incorrect/.test(error.message) && !error.message.includes('wrong private worker password'));
    await assert.rejects(readFile(join(target, 'home-migration.json')), /ENOENT/);
    const imported = await runHomeTransferWorker(node, [worker, target, 'import', bundle], password);
    assert.equal(imported.includes(password), false); assert.equal((JSON.parse(imported) as { bundle: string }).bundle, bundle);
    const actual = new Persistence(join(target, 'ada.sqlite')); await actual.ready;
    try { assert.equal((await actual.knowledge('inspect', note.recordId))?.content.kind, 'source'); } finally { await actual.close(); }
  } finally { forgetDataKey(source); forgetDataKey(target); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
