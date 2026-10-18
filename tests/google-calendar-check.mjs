import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { _electron as electron } from 'playwright';
const output = {};
const root = await mkdtemp(join(tmpdir(), 'Ada-calendar-check-'));
await mkdir('tmp/calendar-check', { recursive: true });
let app, calendar;
const check = (id, detail) => { output[id] = { passed: true, detail }; };
try {
  await build({ entryPoints: ['apps/server/src/work/google-calendar.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'tmp/calendar-check/service.mjs', logLevel: 'silent' });
  const { GoogleCalendar, googleReadScopes: calendarScopes } = await import('../tmp/calendar-check/service.mjs?' + Date.now());
  const calls = [];
  let mode = 'normal', refreshes = 0, pendingResolve;
  const fetcher = async (url, options) => {
    const href = String(url), body = options.body ? new URLSearchParams(options.body) : undefined;
    calls.push({ href, method: options.method, body: body && Object.fromEntries(body), authorization: options.headers?.Authorization });
    if (href === 'https://oauth2.googleapis.com/revoke') return new Response('{}');
    if (href === 'https://oauth2.googleapis.com/token') {
      if (mode === 'hold') await new Promise(resolve => { pendingResolve = resolve; });
      if (body.get('grant_type') === 'refresh_token') { refreshes++; if (mode === 'revoked') return new Response('{}', { status: 400 }); }
      return Response.json({ token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: mode === 'expire' ? 1 : 3600, scope: [...calendarScopes, ...(mode === 'broad' ? ['https://www.googleapis.com/auth/calendar'] : [])].join(' ') });
    }
    assert.equal(new URL(href).origin, 'https://www.googleapis.com');
    assert.equal(options.method, 'GET');
    if (mode === 'rate') return new Response('{}', { status: 429 });
    if (mode === 'oversize') return new Response('x'.repeat(2000001));
    if (mode === 'readhold') await new Promise(resolve => { pendingResolve = resolve; });
    return Response.json({ items: [{ id: 'primary', summary: 'Meeting fixture-access fixture-refresh fixture-secret', description: 'Quoted "text"' }], nextPageToken: 'next-page' });
  };
  calendar = new GoogleCalendar(root, fetcher);
  assert.deepEqual(await calendar.state(), { configured: false, connected: false, authorizing: false });
  await assert.rejects(calendar.read('calendars', {}, new AbortController().signal), /Connect/);
  const configure = () => calendar.configure('1234567890-fixture.apps.googleusercontent.com', 'fixture-secret');
  await configure();
  const login = async () => {
    const url = new URL((await calendar.authorize()).url);
    assert.deepEqual(url.searchParams.get('scope').split(' '), calendarScopes);
    assert.equal(url.searchParams.get('include_granted_scopes'), 'false');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(new URL(url.searchParams.get('redirect_uri')).hostname, '127.0.0.1');
    const callback = new URL(url.searchParams.get('redirect_uri'));
    callback.search = new URLSearchParams({ state: url.searchParams.get('state'), code: 'fixture-code' });
    return { url, callback };
  };
  let auth = await login();
  const bad = new URL(auth.callback); bad.searchParams.set('state', 'wrong');
  assert.equal((await fetch(bad)).status, 400);
  assert.equal(calls.length, 0);
  assert.match(await (await fetch(auth.callback)).text(), /connected with read-only/);
  const tokenCall = calls.find(c => c.body?.grant_type === 'authorization_code');
  assert.equal(createHash('sha256').update(tokenCall.body.code_verifier).digest('base64url'), auth.url.searchParams.get('code_challenge'));
  assert.equal((await calendar.state()).connected, true);
  check('oauth', 'Loopback callback rejected wrong state, exchanged the code with matching S256 PKCE, requested only the three Calendar and Tasks read-only scopes and connected.');
  const encrypted = await readFile(join(root, 'google-calendar.dpapi'));
  for (const secret of ['fixture-secret', 'fixture-access', 'fixture-refresh']) assert.equal(encrypted.includes(Buffer.from(secret)), false);
  const restarted = new GoogleCalendar(root, fetcher);
  assert.equal((await restarted.state()).connected, true);
  assert.equal(JSON.stringify(await restarted.state()).includes('fixture-'), false);
  let data = await calendar.read('calendars', { count: 1 }, new AbortController().signal);
  assert.equal(data.items.length, 1); assert.equal(data.nextPageToken, 'next-page');
  assert.equal(data.items[0].summary, 'Meeting [redacted] [redacted] [redacted]');
  data = await calendar.read('events', { calendarId: 'shared/name@example.com', timeMin: '2026-10-14T00:00:00Z', timeMax: '2026-10-15T00:00:00Z', pageToken: 'next-page', count: 1 }, new AbortController().signal);
  const eventCall = calls.at(-1), eventUrl = new URL(eventCall.href);
  assert.equal(eventUrl.pathname, '/calendar/v3/calendars/shared%2Fname%40example.com/events');
  assert.equal(eventUrl.searchParams.get('singleEvents'), 'true'); assert.equal(eventUrl.searchParams.get('pageToken'), 'next-page');
  await assert.rejects(calendar.read('events', { calendarId: 'x', timeMin: '2024-01-01', timeMax: '2026-01-01' }, new AbortController().signal), /366/);
  await assert.rejects(calendar.read('calendars', { count: 101 }, new AbortController().signal), /Count/);
  const cancelled = new AbortController(); cancelled.abort(); await assert.rejects(calendar.read('calendars', {}, cancelled.signal));
  mode = 'rate'; await assert.rejects(calendar.read('calendars', {}, new AbortController().signal), /rate limit/);
  mode = 'oversize'; await assert.rejects(calendar.read('calendars', {}, new AbortController().signal), /invalid calendar response/);
  mode = 'normal';
  check('reads', 'Calendar and event reads used GET only, encoded calendar IDs, bounded dates/count/body, preserved pagination, redacted credentials and handled cancellation/rate limits.');
  mode = 'broad'; auth = await login(); assert.match(await (await fetch(auth.callback)).text(), /not connected/);
  mode = 'expire'; auth = await login(); await fetch(auth.callback);
  mode = 'normal'; await calendar.read('calendars', {}, new AbortController().signal); assert.equal(refreshes, 1);
  mode = 'expire'; auth = await login(); await fetch(auth.callback);
  mode = 'revoked'; await assert.rejects(calendar.read('calendars', {}, new AbortController().signal), /rejected/); assert.equal((await calendar.state()).connected, false);
  mode = 'hold'; auth = await login(); const callbackPromise = fetch(auth.callback);
  while (!pendingResolve) await new Promise(resolve => setTimeout(resolve, 10));
  await calendar.disconnect(); pendingResolve(); pendingResolve = undefined; await callbackPromise;
  assert.equal((await calendar.state()).connected, false); await assert.rejects(readFile(join(root, 'google-calendar.dpapi')), { code: 'ENOENT' });
  mode = 'normal'; await configure(); auth = await login(); await fetch(auth.callback);
  mode = 'readhold'; const readPromise = calendar.read('calendars', {}, new AbortController().signal);
  while (!pendingResolve) await new Promise(resolve => setTimeout(resolve, 10));
  await calendar.disconnect(); pendingResolve(); pendingResolve = undefined; await assert.rejects(readPromise, /disconnected/);
  assert.equal(calls.at(-1).href, 'https://oauth2.googleapis.com/revoke');
  assert.equal((await calendar.state()).configured, false);
  check('security', 'Windows DPAPI ciphertext concealed all fixture credentials and a fresh instance decrypted it. Status exposed no secrets. Broader grants were rejected, refresh/revocation worked, disconnect removed storage and discarded late OAuth/read results.');
  const rendererEntry = resolve('tmp/calendar-check/renderer.tsx');
  await writeFile(rendererEntry, `import React from 'react'; import {createRoot} from 'react-dom/client'; import '../../apps/desktop/src/renderer/style.css'; import '../../apps/desktop/src/renderer/models.css'; import {GoogleCalendarSettings} from '../../apps/desktop/src/renderer/google-calendar-settings.tsx'; createRoot(document.getElementById('root')!).render(<GoogleCalendarSettings/>);`);
  await build({ entryPoints: [rendererEntry], bundle: true, platform: 'browser', outfile: 'tmp/calendar-check/renderer.js', jsx: 'automatic', logLevel: 'silent' });
  const script = `window.fixtureState={configured:false,connected:false,authorizing:false}; window.fixtureCalls=[]; window.fixtureLinks=[]; window.fixtureFail=false; window.ada={openExternalLink:async(url)=>{window.fixtureLinks.push(url);},googleCalendar:async(input)=>{if(input){window.fixtureCalls.push(input);if(window.fixtureFail)throw Error('fixture');if(input.action==='configure')window.fixtureState={configured:true,connected:false,authorizing:false};if(input.action==='authorize')window.fixtureState={configured:true,connected:false,authorizing:true};if(input.action==='check')window.fixtureState={configured:true,connected:true,authorizing:false,access:'ready'};if(input.action==='disconnect')window.fixtureState={configured:false,connected:false,authorizing:false};}return window.fixtureState;}};`;
  await writeFile('tmp/calendar-check/index.html', `<html><head><link rel="stylesheet" href="renderer.css"><style>body{background:var(--surface-field);padding:20px}html,body,#root{height:auto;overflow:auto}</style></head><body><div id="root"></div><script>${script}</script><script src="renderer.js"></script></body></html>`);
  assert.ok(process.env.ADA_CHECK_DESKTOP, 'Run the UI check through scripts/native-background-check.mjs.');
  await writeFile('tmp/calendar-check/electron.cjs', `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:620,height:700,show:true,webPreferences:{nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});w.loadFile(require('node:path').join(__dirname,'index.html'));});`);
  const electronEnv = { ...process.env }; delete electronEnv.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('tmp/calendar-check/electron.cjs')], env: electronEnv });
  const page = await app.firstWindow();
  await page.getByRole('status').filter({ hasText: 'Not connected' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Connect with Google', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Set up Google connection' }).click();
  await page.getByLabel('Google client ID', { exact: true }).fill('1234567890-fixture.apps.googleusercontent.com');
  await page.getByLabel('Google client secret', { exact: true }).fill('fixture-secret');
  assert.equal(await page.getByLabel('Google client secret', { exact: true }).getAttribute('type'), 'password');
  await page.getByRole('button', { name: 'Save OAuth client' }).click();
  await page.getByRole('button', { name: 'Connect with Google', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Waiting for Google' }).waitFor();
  await page.evaluate(() => { window.fixtureState = { configured: true, connected: true, authorizing: false }; });
  await page.getByRole('status').filter({ hasText: 'Signed in, access not checked' }).waitFor();
  await page.evaluate(() => { window.fixtureState = { configured: true, connected: true, authorizing: false, access: 'blocked',
    error: "Google Calendar API is disabled for this OAuth client's project. Enable it in Google Cloud, then choose Check access.",
    setupUrl: 'https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/overview?project=1234567890' }; });
  await page.getByRole('status').filter({ hasText: 'Read access blocked' }).waitFor();
  for (const width of [360, 620]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const fonts = await page.locator('.calendar-actions button').evaluateAll(nodes => nodes.map(node => ({ family: getComputedStyle(node).fontFamily, size: getComputedStyle(node).fontSize })));
    assert.ok(fonts.every(font => font.family === fonts[0].family && font.size === '13px'));
    await page.screenshot({ path: `tmp/calendar-check/blocked-${width}.png`, fullPage: true });
  }
  await page.getByRole('button', { name: 'Enable Calendar API' }).click();
  assert.equal((await page.evaluate(() => window.fixtureLinks))[0], 'https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/overview?project=1234567890');
  await page.getByRole('button', { name: 'Check access', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Connected, read-only' }).waitFor();
  assert.equal(await page.getByText('Google Calendar API is disabled', { exact: false }).count(), 0);
  await page.evaluate(() => { window.fixtureState = { configured: true, connected: true, authorizing: false, access: 'ready', tasks: { access: 'permission-needed' } }; });
  await page.getByText('Reconnect to grant access', { exact: true }).waitFor();
  for (const width of [360, 620]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `tmp/calendar-check/tasks-permission-${width}.png`, fullPage: true });
  }
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Not connected' }).waitFor();
  await page.getByRole('button', { name: 'Set up Google connection' }).click();
  await page.getByRole('button', { name: 'Enable Tasks API', exact: true }).click();
  assert.equal((await page.evaluate(() => window.fixtureLinks)).at(-1), 'https://console.cloud.google.com/apis/library/tasks.googleapis.com');
  await page.getByLabel('Google client ID', { exact: true }).fill('1234567890-fixture.apps.googleusercontent.com');
  await page.getByLabel('Google client secret', { exact: true }).fill('fixture-secret');
  await page.evaluate(() => { window.fixtureFail = true; });
  await page.getByRole('button', { name: 'Save OAuth client' }).click();
  await page.getByText('Calendar connection failed.', { exact: false }).waitFor();
  assert.equal(await page.getByLabel('Google client secret', { exact: true }).inputValue(), 'fixture-secret');
  for (const width of [360, 620]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.screenshot({ path: 'tmp/calendar-check/settings.png', fullPage: true });
  check('settings', 'Rendered the real Settings component in Electron. Configuration, password masking, connection polling, read-only status, disconnect and draft-preserving errors worked at 360 and 620 pixels without horizontal overflow. Screenshot retained in tmp/calendar-check/settings.png.');
  await app.close(); app = undefined;
  const types = spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'npm', process.platform === 'win32' ? ['/d', '/s', '/c', 'npm run typecheck'] : ['run','typecheck'], { encoding: 'utf8', timeout: 90000 });
  assert.equal(types.status, 0, types.stdout + types.stderr);
  const entries = ['calendar-http', 'http-request-target', 'tool-catalog', 'models'];
  await build({ entryPoints: entries.map(name => `tests/${name}.test.ts`), outdir: 'tmp/calendar-check', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', loader: { '.md': 'text' }, external: ['better-sqlite3', 'sqlite-vec', 'playwright-core', '@napi-rs/canvas'], define: { __ADA_BUILD__: JSON.stringify({ version: 'fixture', commit: 'fixture', sourceHash: 'fixture', node: process.version }) }, logLevel: 'silent' });
  await build({ entryPoints: ['apps/server/src/worker.ts', 'apps/server/src/text-worker.ts'], outdir: 'tmp/calendar-check', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', loader: { '.md': 'text' }, external: ['better-sqlite3', 'sqlite-vec', 'playwright-core', '@napi-rs/canvas'], define: { __ADA_BUILD__: JSON.stringify({ version: 'fixture', commit: 'fixture', sourceHash: 'fixture', node: process.version }) }, logLevel: 'silent' });
  for (const name of await readdir('apps/server/src')) if (/^migration.*\.sql$/.test(name)) await copyFile(`apps/server/src/${name}`, `tmp/calendar-check/${name}`);
  const regressions = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...entries.map(name => `tmp/calendar-check/${name}.test.cjs`)], { encoding: 'utf8', timeout: 90000 });
  assert.equal(regressions.status, 0, regressions.stdout + regressions.stderr);
  check('regression', 'TypeScript and calendar HTTP, request-target, tool-catalog and model regression tests passed. HTTP required authentication, returned sanitized state, launched authorization and disconnected without write actions. No live credentials, model invocation or owner data were used.');
} catch (error) { console.error(error.stack); output.error = error.message; }
finally { if (app) await app.close(); if (calendar) await calendar.disconnect(); await rm(root, { recursive: true, force: true }); }
console.log(JSON.stringify(output));
if (Object.values(output).filter(v => v?.passed).length !== 5) process.exitCode = 1;
