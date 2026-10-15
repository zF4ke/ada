import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectHostEnvironment } from '../apps/server/src/host-environment.ts';
import { readConversationTool } from '../apps/server/src/conversation/retrieval.ts';
import { readDiagnosticTool } from '../apps/server/src/work/diagnostic-tools.ts';
import type { ConversationReadStore } from '../apps/server/src/conversation/retrieval.ts';

test('host discovery verifies starting paths without loading retained state or credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ada-host-map-'));
  try {
    const data = join(root, 'data'), home = join(root, 'owner'), checkout = join(home, 'Projects', 'ada'), codex = join(root, 'custom-codex');
    await mkdir(data, { recursive: true }); await mkdir(join(checkout, '.git'), { recursive: true });
    await mkdir(codex); await writeFile(join(checkout, 'package.json'), JSON.stringify({ name: 'ada' }));
    await writeFile(join(data, 'source-checkout.json'), JSON.stringify({ path: checkout }));
    await writeFile(join(data, 'ada.sqlite'), 'retained-private-sentinel');
    await writeFile(join(data, 'connection.json'), JSON.stringify({ token: 'secret-credential-sentinel' }));
    await writeFile(join(codex, 'state_5.sqlite'), 'external-private-sentinel');
    const result = await inspectHostEnvironment(data, { home, codexHome: codex, cwd: root, environment: {} });
    assert.ok('locations' in result);
    assert.equal(result.sourceCheckout, checkout);
    assert.equal(result.executionHost!.toolsRunOn, 'server-host');
    assert.equal(result.locations!.find(item => item.path === join(data, 'ada.sqlite'))!.status, 'present');
    assert.equal(result.locations!.find(item => item.path === join(codex, 'state_5.sqlite'))!.status, 'present');
    assert.equal(result.locations!.find(item => item.path === join(home, 'Documents'))!.status, 'missing');
    const serialized = JSON.stringify(result);
    assert.doesNotMatch(serialized, /retained-private-sentinel|external-private-sentinel|secret-credential-sentinel/);
    assert.ok(serialized.length < 12_000);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('broken source configuration does not hide the other starting points', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ada-host-map-error-'));
  try {
    await writeFile(join(root, 'source-checkout.json'), '{broken');
    const result = await inspectHostEnvironment(root, { home: root, cwd: root, environment: {} });
    assert.ok('locations' in result);
    assert.equal(result.sourceCheckout, null); assert.match(result.sourceCheckoutError!, /configuration/);
    assert.ok(result.locations!.some(item => item.path === root && item.status === 'present'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('conversation and task diagnostics share the same metadata-only lookup without starting work', async () => {
  const fixture = { dataDirectory: undefined } as ConversationReadStore;
  const direct = await readConversationTool(fixture, { id: 'host', name: 'inspect_host_environment', arguments: {} },
    { commandId: 'question', targetId: null }, new AbortController().signal);
  assert.equal(direct.rejected, false);
  assert.deepEqual(direct.value, await readDiagnosticTool(fixture, 'inspect_host_environment', {}));
  assert.equal((direct.value as { unavailable: boolean }).unavailable, true);
});
