import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada model configuration bridge ')), fixture = productPreviewFixture();
const token = randomBytes(32).toString('hex'), instanceId = randomUUID(), attempts = [];
const revision = () => createHash('sha256').update(JSON.stringify(fixture.models.configuration)).digest('hex');
const refreshRevision = () => { fixture.models.configurationRevision = revision(); };
fixture.models.nativeWebSupported = true;refreshRevision();
let conflict = true, invalid = false, desktop;
const server = createServer((request, response) => { void (async () => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end();return; }
  const url = new URL(request.url, 'http://fixture');
  const answer = (value, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' });response.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') { answer({ version: 1, instanceId });return; }
  if (url.pathname === '/v1/models/configuration') {
    let body = '';for await (const bytes of request) body += bytes;
    const configuration = JSON.parse(body), expected = request.headers['x-ada-model-configuration-revision'];attempts.push({ configuration, expected });
    if (invalid) { answer({ error: 'configuration_invalid', message: 'Synthetic invalid setting.' }, 400);return; }
    if (conflict) { conflict = false;fixture.models.configuration.zenPolicy = 'external-cas-policy';refreshRevision(); }
    if (expected !== revision()) { answer({ error: 'configuration_changed', message: 'Model settings changed.' }, 409);return; }
    fixture.models.configuration = configuration;refreshRevision();answer(fixture.models);return;
  }
  if (url.pathname === '/v1/models/search') { answer({ configured: false });return; }
  fixture.handle(request, response, url);
})().catch(error => { if (!response.headersSent) response.writeHead(500);response.end(JSON.stringify({ message: error.message })); }); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, token, instanceId, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], autoHide: false, shortcut: 'Control+Alt+Shift+F9', alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath };delete env.ELECTRON_RUN_AS_NODE;
const until = async condition => { const deadline = Date.now() + 15_000;while (!await condition()) { assert.ok(Date.now() < deadline, 'Expected disposable model UI state.');await new Promise(done => setTimeout(done, 25)); } };
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const page = await mainDesktopPage(desktop);await backgroundDesktop(desktop);await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>window.ada.setKeepOpen(true));
  await page.locator('.model-trigger').click();const control=page.getByRole('switch',{name:'Web search',exact:true});await control.waitFor();assert.equal(await control.isChecked(),false);assert.equal(attempts.length,0);
  await control.click();await until(()=>attempts.length===2&&fixture.models.configuration.routes[0].nativeWeb===true);assert.equal(await control.isChecked(),true);assert.equal(fixture.models.configuration.zenPolicy,'external-cas-policy');assert.notEqual(attempts[0].expected,attempts[1].expected);
  invalid=true;await control.click();await page.getByText('Could not save Web search. Try again.',{exact:true}).waitFor();assert.equal(await control.isChecked(),true);assert.equal(attempts.length,3,'Ordinary400 errors must not be retried as conflicts.');
  invalid=false;await control.click();await until(()=>attempts.length===4&&fixture.models.configuration.routes[0].nativeWeb===false);
  const output=resolve(process.env.ADA_SETTINGS_SCREENSHOTS||'artifacts/model-configuration-bridge');await mkdir(output,{recursive:true});
  for(const width of [460,760]){await desktop.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows().find(window=>window.webContents.getURL()==='ada://app/index.html').setContentSize(width,760),width);await page.waitForTimeout(200);await page.locator('.model-panel').screenshot({path:join(output,`models-${width}.png`)});}
  delete fixture.models.nativeWebSupported;await page.getByRole('button',{name:'Refresh model information',exact:true}).click();await control.waitFor({state:'detached'});assert.equal(attempts.length,4);
  assert.deepEqual(errors,[]);const report={scope:'Actual disposable Electron main/IPC/preload/contextBridge/renderer against a fake public configuration API. No owner data or inference.',conflictRetryAcrossContextBridge:true,externalChangePreserved:true,expectedRevisionUpdated:true,ordinary400NotRetried:true,failedMutationQueueContinues:true,oldServerCapabilityAbsentHidesOption:true,widths:[460,760],attempts:attempts.length};await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
} finally {
  await desktop?.close();for(const client of fixture.clients)client.end();server.closeAllConnections();await new Promise(done=>server.close(done));
  assert.equal(resolve(directory,'..'),resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada model configuration bridge '));await rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:150});
}
