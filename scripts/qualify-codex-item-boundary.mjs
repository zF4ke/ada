import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import assert from 'node:assert/strict';
import { prepareCodexCatalog } from '../apps/server/src/codex/catalog.ts';

// This fixture uses a fresh Codex home and a localhost Responses server. It never uses account credentials.
const binary = process.env.ADA_CODEX_FIXTURE_BINARY ?? join(process.env.APPDATA, 'npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
const folder = await mkdtemp(join(tmpdir(), 'Ada Codex protocol fixture '));
const results = [];
const source = await readFile(resolve('apps/server/src/codex/session.ts'), 'utf8');
const literal = source.match(/export const minimalCodexConfig: RpcObject = (\{[\s\S]*?\n\});/);
if (!literal) throw new Error('Cannot locate the current minimal Codex config.');
const current = Function('codexToolNamespace', `return (${literal[1]});`)('ada');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

try {
  for (const variant of ['baseline', 'closed-host', 'catalog-direct', 'catalog-owned-tools', 'catalog-thread-only']) {
    const home = join(folder, variant), workspace = join(home, 'workspace');
    await mkdir(workspace, { recursive: true });
    let responseSequence = 0, catalogHandle;
    const requests = [];
    const server = createServer(async (request, response) => {
      if (request.method !== 'POST' || !request.url.endsWith('/responses')) { response.writeHead(404); response.end(); return; }
      let body = ''; for await (const chunk of request) body += chunk;
      const parsed = JSON.parse(body);
      requests.push({ tools: parsed.tools ?? parsed.input?.filter(item => item.type === 'additional_tools').flatMap(item => item.tools), input: parsed.input });
      const number = ++responseSequence, id = `resp_fixture_${number}`;
      const controlled = variant === 'catalog-owned-tools';
      if (controlled && number === 1) assert.deepEqual(requests[0].tools.map(tool => ({ type: tool.type, name: tool.name, tools: tool.tools?.map(tool => tool.name) })), [{ type: 'namespace', name: 'ada', tools: ['fixture'] }]);
      const item = number === 1
        ? { type: 'custom_tool_call', id: 'ctc_fixture', call_id: 'call_fixture', name: 'exec', input: 'text("fixture-only");', status: 'completed' }
        : controlled && number <= 4 ? { type: 'function_call', id: `fc_fixture_${number}`, call_id: `call_fixture_${number}`, namespace: number === 2 ? 'clock' : number === 3 ? 'collaboration' : 'ada', name: number === 2 ? 'sleep' : number === 3 ? 'list_agents' : 'fixture', arguments: JSON.stringify(number === 2 ? { duration_ms: 1 } : {}), status: 'completed' }
        : { type: 'message', id: `msg_fixture_${number}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Fixture complete.', annotations: [] }] };
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const send = event => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      send({ type: 'response.created', response: { id, object: 'response', status: 'in_progress', output: [] } });
      send({ type: 'response.output_item.added', output_index: 0, item });
      send({ type: 'response.output_item.done', output_index: 0, item });
      send({ type: 'response.completed', response: { id, object: 'response', status: 'completed', output: [item], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } });
      response.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    let extra = '';
    if (variant.startsWith('catalog-')) {
      const cache = JSON.parse(await readFile(join(process.env.USERPROFILE, '.codex/models_cache.json'), 'utf8'));
      const model = structuredClone(cache.models.find(model => model.slug === 'gpt-6.1-sol'));
      if (variant === 'catalog-owned-tools') {
        await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [model] }));
        catalogHandle = await prepareCodexCatalog(workspace, model.slug, { codexHome: home });
      }
      model.tool_mode = 'direct';
      if (['catalog-owned-tools', 'catalog-thread-only'].includes(variant)) {
        model.experimental_supported_tools = [];
        model.node_repl_disabled = true;
        model.supports_search_tool = false;
      }
      await writeFile(join(home, 'models.json'), JSON.stringify({ models: [model] }));
      if (!['catalog-thread-only', 'catalog-owned-tools'].includes(variant)) extra = `model_catalog_json = ${JSON.stringify(join(home, 'models.json')).replaceAll('\\\\', '/')}\n`;
    }
    await writeFile(join(home, 'config.toml'), `model_provider = "fixture"\nmodel = "gpt-6.1-sol"\n${extra}[model_providers.fixture]\nname = "Offline fixture"\nbase_url = "http://127.0.0.1:${port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\n`);
    const env = { ...process.env, CODEX_HOME: home, CODEX_SQLITE_HOME: home, CODEX_DISABLE_UPDATE_CHECK: '1' };
    for (const name of Object.keys(env)) if (/^(CODEX_|T3_|T3CODE_|OPENAI_|AZURE_OPENAI_)/i.test(name) && !['CODEX_HOME', 'CODEX_SQLITE_HOME', 'CODEX_DISABLE_UPDATE_CHECK'].includes(name)) delete env[name];
    const args = catalogHandle ? ['-c', 'model_provider="fixture"', '-c', `model_catalog_json=${JSON.stringify(catalogHandle.path)}`, 'app-server', '--stdio'] : ['app-server', '--stdio'];
    const child = spawn(binary, args, { cwd: workspace, env, windowsHide: true, stdio: 'pipe' });
    let buffer = '', sequence = 0, stderr = '', adaCalls = 0;
    const pending = new Map(), events = [];
    let resolveTurn, rejectTurn;
    const completed = new Promise((resolve, reject) => { resolveTurn = resolve; rejectTurn = reject; });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
    child.on('error', rejectTurn);
    child.stdout.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\n')) {
        const end = buffer.indexOf('\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        const message = JSON.parse(line);
        if (message.id !== undefined && !message.method) {
          const waiter = pending.get(message.id); pending.delete(message.id);
          if (message.error) waiter?.reject(new Error(JSON.stringify(message.error))); else waiter?.resolve(message.result);
        } else if (message.method) {
          if (message.id !== undefined) {
            if (message.method === 'item/tool/call' && message.params.namespace === 'ada' && message.params.tool === 'fixture') {
              adaCalls++;
              child.stdin.write(`${JSON.stringify({ id: message.id, result: { contentItems: [{ type: 'inputText', text: 'Fixture observed without effects.' }, { type: 'inputImage', imageUrl: png }], success: true } })}\n`);
            } else child.stdin.write(`${JSON.stringify({ id: message.id, error: { code: -32601, message: 'No other fixture tool is executable.' } })}\n`);
          }
          events.push(message);
          if (message.method === 'turn/completed') resolveTurn(message.params.turn);
        }
      }
    });
    const rpc = (method, params) => new Promise((resolve, reject) => {
      const id = `fixture-${++sequence}`; pending.set(id, { resolve, reject }); child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
    const timeout = setTimeout(() => rejectTurn(new Error('Fixture turn timed out.')), 30000);
    try {
      await rpc('initialize', { clientInfo: { name: 'ada_offline_fixture', version: '1.0.0' }, capabilities: { experimentalApi: true } });
      child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
      const listed = await rpc('model/list', { includeHidden: true });
      const metadataProbe = { listedModels: listed.data.length, cachePresentAfterList: await stat(join(home, 'models_cache.json')).then(() => true, () => false) };
      const config = { ...current, 'features.sleep_tool': false, 'features.daemon_auto_start': false };
      if (variant !== 'baseline') config['features.code_mode_host'] = { enabled: false, disable_in_process_fallback: true };
      if (['catalog-owned-tools', 'catalog-thread-only'].includes(variant)) {
        config['agents.enabled'] = false;
        config['tools.experimental_request_user_input.enabled'] = false;
        config['tools.update_plan.enabled'] = false;
      }
      if (variant === 'catalog-thread-only') config.model_catalog_json = join(home, 'models.json');
      const started = await rpc('thread/start', { cwd: workspace, ephemeral: true, model: 'gpt-6.1-sol', modelProvider: 'fixture', approvalPolicy: 'never', sandbox: 'read-only', baseInstructions: 'Return fixture text. Use only the offered ada fixture tool if needed.', developerInstructions: '', environments: [], selectedCapabilityRoots: [], config, dynamicTools: [{ type: 'namespace', name: 'ada', description: 'Only non-executing fixture tools.', tools: [{ type: 'function', name: 'fixture', description: 'Non-executing fixture.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] }] });
      await rpc('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'Offline protocol fixture.' }], model: 'gpt-6.1-sol', effort: 'low' });
      const turn = await completed;
      const imageReturnedToModel = requests.slice(1).some(request => request.input.some(item => JSON.stringify(item).includes('input_image')));
      if (variant === 'catalog-owned-tools') { assert.equal(adaCalls, 1); assert.equal(imageReturnedToModel, true); }
      results.push({ variant, status: turn.status, error: turn.error, metadataProbe, requestCount: requests.length, adaCalls, imageReturnedToModel, exposedTools: requests[0]?.tools.map(tool => ({ type: tool.type, name: tool.name, tools: tool.tools?.map(item => ({ name: item.name })) })), returnedInput: requests.slice(1).map(request => request.input.filter(item => ['custom_tool_call_output', 'function_call_output'].includes(item.type))), items: events.filter(event => ['item/started', 'item/completed'].includes(event.method)).map(event => ({ method: event.method, item: event.params.item })) });
    } catch (error) {
      results.push({ variant, error: error.message, requestCount: requests.length, adaCalls, outputs: requests.slice(1).map(request => request.input.filter(item => ['custom_tool_call_output', 'function_call_output'].includes(item.type))), stderr });
    } finally {
      clearTimeout(timeout); child.stdin.end();
      const kill = setTimeout(() => child.kill(), 2000);
      await new Promise(resolve => child.once('close', resolve)); clearTimeout(kill);
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      await catalogHandle?.cleanup();
    }
  }
  await mkdir('artifacts/codex-protocol-0.163.0', { recursive: true });
  await writeFile('artifacts/codex-protocol-0.163.0/qualification.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.map(({ exposedTools, returnedInput, items, ...rest }) => ({ ...rest, tools: exposedTools?.map(tool => ({ type: tool.type, name: tool.name, namespace: tool.namespace, tools: tool.tools?.map(item => item.name) })), itemTypes: items?.map(item => item.item.type) })), null, 2));
  assert.equal(results.some(result => result.error), false, 'The Codex fake-provider qualification failed.');
} finally {
  assert.equal(dirname(resolve(folder)), resolve(tmpdir()));
  assert.ok(basename(folder).startsWith('Ada Codex protocol fixture '));
  await rm(folder, { recursive: true, force: true });
}
