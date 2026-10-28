import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const output = resolve(process.env.ADA_SETTINGS_SCREENSHOTS || 'artifacts/model-web-search-ui');
await mkdir(output, { recursive: true });
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ModelWebSearch} from './apps/desktop/src/renderer/model-web-search.tsx';
import {ModelReasoning} from './apps/desktop/src/renderer/model-reasoning.tsx';
import {WindowSettings} from './apps/desktop/src/renderer/window-settings.tsx';
import './apps/desktop/src/renderer/style.css';
import './apps/desktop/src/renderer/models.css';
const model='codex/gpt-6.1-sol';
const state={configuration:{version:1,selected:model,routes:[{model,providers:[],charging:'subscription',effort:'medium'}],embedding:null},catalog:[]};
window.fixture={writes:[],fail:false,routeMissing:false,delay:false,settle:null};
window.ada={setAutoHide:async()=>{},setOpenExpanded:async()=>{}};
function Fixture(){
 const [checked,setChecked]=useState(false);
 return <main style={{padding:24}}><section id="model-controls"><ModelReasoning state={state} busy={false} save={async()=>{}}/>
 <ModelWebSearch checked={checked} busy={false} save={async value=>{window.fixture.writes.push(value);if(window.fixture.delay)await new Promise(resolve=>window.fixture.settle=resolve);if(window.fixture.routeMissing)throw Error('This model is no longer enabled. Select it again before changing its settings.');if(window.fixture.fail)throw Error('Synthetic save failure');setChecked(value);}}/>
 </section><section id="neighbor" style={{padding:12}}><WindowSettings autoHide={false} openExpanded={false}/></section></main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
` }, bundle: true, write: false, outfile: 'model-web-search-fixture.js', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl' } });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 500 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<html><head></head><body><div id="root"></div></body></html>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  const control = page.getByRole('switch', { name: 'Web search', exact: true });
  await control.waitFor();
  assert.equal(await control.isChecked(), false);
  assert.equal(await page.evaluate(() => window.fixture.writes.length), 0, 'Mounting must not enable or save Web search.');
  assert.match(await control.getAttribute('aria-describedby'), /\S/);
  const typography = [];
  for (const width of [460, 760]) {
    await page.setViewportSize({ width, height: 500 });
    typography.push(await page.evaluate(() => {
      const row = document.querySelector('.model-web-search .setting-toggle'), helper = document.querySelector('.model-web-search .setting-detail'), peer = document.querySelector('.window-settings label');
      const read = element => { const css = getComputedStyle(element), box = element.getBoundingClientRect();return { fontFamily: css.fontFamily, fontSize: css.fontSize, fontWeight: css.fontWeight, lineHeight: css.lineHeight, x: box.x, y: box.y, width: box.width, height: box.height }; };
      return { width: innerWidth, row: read(row), helper: read(helper), peer: read(peer), helperGap: helper.getBoundingClientRect().top - row.getBoundingClientRect().bottom, overflow: document.documentElement.scrollWidth > innerWidth };
    }));
    const measured = typography.at(-1);
    assert.equal(measured.overflow, false);assert.equal(measured.row.fontFamily, measured.peer.fontFamily);assert.equal(measured.row.fontSize, measured.peer.fontSize);assert.equal(measured.row.fontWeight, measured.peer.fontWeight);assert.equal(measured.row.lineHeight, measured.peer.lineHeight);assert.equal(measured.helperGap, 8);
    await page.locator('#model-controls').screenshot({ path: resolve(output, `controls-${width}.png`) });
  }
  await page.evaluate(() => { window.fixture.delay = true; });
  await control.focus();await page.keyboard.press('Space');
  await page.waitForFunction(() => window.fixture.writes.length === 1);
  assert.equal(await control.isChecked(), true);assert.equal(await control.isDisabled(), true);assert.equal(await control.getAttribute('aria-busy'), 'true');
  assert.equal(await control.evaluate(element => getComputedStyle(element).opacity), '1');
  assert.equal(await page.getByRole('button', { name: 'High', exact: true }).isDisabled(), false);
  assert.equal(await page.getByRole('switch', { name: 'Open expanded', exact: true }).isDisabled(), false);
  await page.evaluate(() => { window.fixture.delay = false; window.fixture.settle(); });
  await page.waitForFunction(() => document.querySelector('.model-web-search input').disabled === false);
  await page.evaluate(() => { window.fixture.fail = true; });
  await control.click();await page.getByText('Could not save Web search. Try again.', { exact: true }).waitFor();
  assert.equal(await control.isChecked(), true, 'Failure must retain the acknowledged setting.');
  await page.evaluate(() => { window.fixture.fail = false; });
  await control.click();await page.waitForFunction(() => document.querySelector('.model-web-search input').checked === false);
  assert.equal(await page.getByText('Could not save Web search. Try again.', { exact: true }).count(), 0);
  await page.evaluate(() => { window.fixture.routeMissing = true; });await control.click();
  await page.getByText('This model is no longer enabled. Select it again before changing its settings.', { exact: true }).waitFor();assert.equal(await control.isChecked(), false);
  assert.deepEqual(errors, []);
  const report = { scope: 'Isolated renderer component with fake saves. No native desktop, owner configuration, server or model calls.', defaultOffWithoutWrite: true, keyboardToggle: true, pendingSwitchNotDimmed: true, unrelatedControlsRemainEnabled: true, acknowledgedStateRetainedAfterFailure: true, retry: true, specificRouteDisabledError: true, typography, nativeGeometryChecked: false };
  await writeFile(resolve(output, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
