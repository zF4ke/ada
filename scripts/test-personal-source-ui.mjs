import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const root = await mkdtemp(join(tmpdir(), 'Ada source UI ')), output = resolve('artifacts/personal-source-ui');
await mkdir(output, { recursive: true });
let desktop;
try {
  await build({ bundle: true, platform: 'browser', target: 'chrome148', format: 'iife', outfile: join(root, 'ui.js'), loader: { '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' }, stdin: { resolveDir: process.cwd(), sourcefile: 'personal-source-fixture.tsx', loader: 'tsx', contents: `
import React from 'react';import {createRoot}from'react-dom/client';import{PersonalSourceSettings}from'./apps/desktop/src/renderer/personal-source.tsx';
import './apps/desktop/src/renderer/design-system/tokens.css';import './apps/desktop/src/renderer/models.css';
let configuration={version:1,mode:'local',repository:null};window.fixtureCalls=[];
window.ada={personalSource:async(input)=>{if(input){window.fixtureCalls.push(input);if(input.action==='create-fork')throw Error('GitHub authentication expired. Sign in with gh auth login.');if(input.repository?.includes('@'))throw Error('Use a repository URL without credentials.');configuration={version:1,mode:input.mode,repository:input.repository};}return {configuration,upstream:'https://github.com/zF4ke/ada',sourcePath:'C:/fixture/personal-ada',runningCommit:'a'.repeat(40),githubCli:true};},prepareSourceUpdate:async()=>{window.fixtureCalls.push({action:'prepare-update'});},openExternalLink:async(url)=>{window.fixtureCalls.push({action:'open-link',url});}};
createRoot(document.getElementById('root')).render(<PersonalSourceSettings model="codex/gpt-6.1-sol"/>);` } });
  await writeFile(join(root, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="ui.css"><style>body{margin:24px;background:var(--surface-opaque);color:var(--text-body);font:14px/1.6 var(--font-ui)}input{font:inherit;background:#111;color:#eee;border:1px solid #444;border-radius:8px;padding:8px}</style><div id="root"></div><script src="ui.js"></script>');
  await writeFile(join(root, 'main.cjs'), `const{app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const view=new BrowserWindow({width:760,height:860,show:true,webPreferences:{contextIsolation:true,sandbox:true}});view.loadFile(${JSON.stringify(join(root, 'index.html'))});});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ args: [join(root, 'main.cjs')], env });
  const page = await desktop.firstWindow(), errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: 'Manage source and updates' }).click();
  await page.getByRole('radio', { name: /Local Git/ }).waitFor();
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 860), width);
    for (const mode of ['Local Git', 'Fork URL', 'GitHub CLI']) {
      await page.getByRole('radio', { name: new RegExp(mode) }).check();
      await page.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded();
      const geometry = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth || document.querySelector('.personal-source-form').scrollWidth > document.querySelector('.personal-source-form').clientWidth, typography: [...document.querySelectorAll('.personal-source-mode strong')].map(element => { const style = getComputedStyle(element); return [style.fontFamily, style.fontSize, style.fontWeight]; }) }));
      assert.equal(geometry.overflow, false); for (const type of geometry.typography) { assert.match(type[0], /Segoe UI/); assert.equal(type[1], '13px'); assert.equal(type[2], '600'); }
      await page.screenshot({ path: join(output, `${width}-${mode.replaceAll(' ', '-')}.png`) });
    }
  }
  await page.getByRole('button', { name: 'Create fork with GitHub CLI', exact: true }).click();
  await page.getByRole('alert').getByText(/authentication expired/).waitFor();
  assert.equal(await page.getByLabel('New fork name').inputValue(), 'ada');
  await page.getByRole('radio', { name: /Fork URL/ }).check();
  await page.getByLabel('Repository URL').fill('https://github.com/fixture-owner/ada');
  await page.getByRole('button', { name: 'Prepare update with Ada', exact: true }).click();
  await page.getByRole('status').getByText(/Update request received/).waitFor();
  const calls = await page.evaluate(() => window.fixtureCalls);
  assert.deepEqual(calls.at(-1), { action: 'prepare-update' });
  assert.equal(calls.at(-2).repository, 'https://github.com/fixture-owner/ada');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ widths: [460, 760], modes: 3, failurePreserved: true, updatePreparedForReview: true, errors, output }));
} finally { await desktop?.close(); assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada source UI '))); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
