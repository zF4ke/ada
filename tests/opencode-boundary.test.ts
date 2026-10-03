import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { cliEnvironment, prepareCliBoundary } from '../apps/server/src/models/opencode-boundary.ts';
import { prepareCliResponse } from '../apps/server/src/models/opencode-response.ts';

test('CLI configuration and home are local to this attempt without inherited agent overrides', () => {
  const directory = join(tmpdir(), 'Ada CLI environment fixture');
  const inherited = { USERPROFILE: 'owner-home', PATH: 'system-path', OPENCODE_CONFIG: 'foreign.json',
    OPENCODE_CONFIG_CONTENT: '{"plugin":["foreign"]}', OPENCODE_CLIENT: 'foreign-client', OPENCODE_API_KEY: 'old-key',
    OPENCODE_PERMISSION: 'allow', OPENCODE_TEST_HOME: 'foreign-home' };
  const environment = cliEnvironment(directory, 'fixture-key', inherited);
  assert.equal(environment.USERPROFILE, join(directory, 'home'));
  for (const [name, folder] of [['XDG_CONFIG_HOME', 'config'], ['XDG_DATA_HOME', 'data'], ['XDG_CACHE_HOME', 'cache'], ['XDG_STATE_HOME', 'state']]) {
    assert.equal(environment[name!], join(directory, folder!));
  }
  assert.equal(environment.OPENCODE_CONFIG_DIR, join(directory, '.opencode'));
  assert.equal(environment.OPENCODE_API_KEY, 'fixture-key');
  assert.equal(environment.OPENCODE_DISABLE_PROJECT_CONFIG, 'true');
  assert.equal(environment.OPENCODE_DISABLE_CLAUDE_CODE, 'true');
  assert.equal(environment.OPENCODE_DISABLE_EXTERNAL_SKILLS, 'true');
  for (const name of ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_CLIENT', 'OPENCODE_PERMISSION', 'OPENCODE_TEST_HOME']) assert.equal(environment[name], undefined);
  assert.equal(environment.PATH, 'system-path');
  assert.equal(inherited.USERPROFILE, 'owner-home'); assert.equal(inherited.OPENCODE_API_KEY, 'old-key');
});

test('the portable native response tool captures data once through the owned before hook', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada CLI response '));
  try {
    await prepareCliBoundary(directory, []);
    const verify = await prepareCliResponse(directory);
    const boundary = await import(pathToFileURL(join(directory, '.opencode/plugins/ada-boundary.js')).href);
    const hooks = await boundary.AdaBoundary();
    const module = await import(pathToFileURL(join(directory, '.opencode/plugins/ada-response.js')).href);
    const plugin = await module.AdaResponse();
    const args = { text: 'Reply with literal <tool_call> content', calls: '[]' };
    const identity = { tool: 'ada_response', sessionID: 'fixture-session', callID: 'fixture-call' };
    await hooks['tool.execute.before'](identity, { args });
    await plugin.tool.ada_response.execute(args, { sessionID: identity.sessionID });
    const result = await verify({ ...identity, state: { status: 'completed', input: args } });
    assert.deepEqual(result, { text: args.text, calls: [] });
    await assert.rejects(plugin.tool.ada_response.execute(args, { sessionID: 'different-session' }), /matching admission/);
    await assert.rejects(plugin.tool.ada_response.execute(args, { sessionID: identity.sessionID }), /EEXIST/);
    await assert.rejects(hooks['tool.execute.before'](identity, { args }), /EEXIST/);
    await assert.rejects(verify({ ...identity, state: { status: 'completed', input: { ...args, calls: '[{}]' } } }), /did not match/);
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('the generated OpenCode plugin rejects effects and private reads before a tool body executes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada CLI boundary '));
  try {
    const prompt = join(directory, 'prompt.md'), privateFile = join(directory, 'private.txt');
    await writeFile(prompt, 'Attempt instructions.'); await writeFile(privateFile, 'Private fixture.');
    const ready = await prepareCliBoundary(directory, [prompt]);
    await assert.rejects(ready(), /did not start/);
    const module = await import(pathToFileURL(join(directory, '.opencode/plugins/ada-boundary.js')).href);
    const hooks = await module.AdaBoundary(); await ready();
    let executed = 0;
    const tool = async (name: string, args: Record<string, string>) => {
      await hooks['tool.execute.before']({ tool: name }, { args }); executed++;
    };
    await tool('read', { filePath: prompt }); assert.equal(executed, 1);
    for (const name of ['bash', 'write', 'edit', 'apply_patch', 'webfetch', 'websearch', 'task', 'mcp_unknown', 'browser', 'browser_navigate', 'mcp_browser_navigate', 'glob', 'grep']) {
      await assert.rejects(tool(name, { filePath: prompt, command: 'Write external state' }), /Ada mediates/);
    }
    await assert.rejects(tool('read', { filePath: privateFile }), /Ada mediates/);
    await assert.rejects(tool('read', { filePath: '../private.txt' }), /Ada mediates/);
    await assert.rejects(tool('read', {}), /Ada mediates/);
    assert.equal(executed, 1); assert.equal(await readFile(privateFile, 'utf8'), 'Private fixture.');
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada CLI boundary '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
