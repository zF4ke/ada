import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const output = resolve(process.env.ADA_SETTINGS_SCREENSHOTS || 'artifacts/model-configuration-ui');await mkdir(output, { recursive: true });
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';import {createRoot} from 'react-dom/client';
import {ModelPicker} from './apps/desktop/src/renderer/models.tsx';
import './apps/desktop/src/renderer/style.css';
const sol='codex/gpt-6.1-sol',astra='codex/gpt-6-astra',glm='z-ai/glm-5.3-flash';
let revision=0,state={nativeWebSupported:true,configured:true,configurationRevision:String(revision),liveVerified:[],embeddingMetadata:null,configuration:{version:1,selected:sol,embedding:null,routes:[{model:sol,providers:[],charging:'subscription',effort:'medium'},{model:astra,providers:[],charging:'subscription'},{model:glm,providers:[],charging:'paid',providerSelection:'automatic'}]},catalog:[]};
window.fixture={writes:[],hold:false,release:null,state:()=>structuredClone(state),support:value=>{if(value)state.nativeWebSupported=true;else delete state.nativeWebSupported;}};
window.ada={models:async()=>structuredClone(state),configureModels:async(configuration,expected)=>{window.fixture.writes.push(structuredClone(configuration));if(window.fixture.hold)await new Promise(done=>window.fixture.release=done);if(expected!==String(revision))return {configurationConflict:true};state={...state,configuration:structuredClone(configuration),configurationRevision:String(++revision)};return structuredClone(state);},
state:async()=>({connectionEpoch:0,local:{navigationShortcuts:{}}}),subscribe:()=>()=>{},onNavigation:()=>()=>{},
displaySettings:async()=>({windowSize:100,interfaceScale:100,fitToContent:true}),
dataSecurity:async()=>({phase:'legacy',recoveryAvailable:false}),webSearch:async()=>({configured:false}),
mediaConnection:async()=>({availability:'not-configured',keyConfigured:false,settings:{enabled:false,endpoint:'',imageModel:'',transcriptionModel:'',speechModel:'',voice:''}}),
plugins:async()=>({state:{format:1,active:{format:1,generation:1,releaseDigest:'a'.repeat(64),buildCompositionDigest:null,packages:[],updatedAt:''},previous:null,pending:null},installed:[],progress:[],host:{kind:'server',id:'fixture',local:true}}),
alertSettings:async()=>({muted:true,volume:0,tasks:false,messages:false,taskSound:'none',messageSound:'none'}),localModels:async()=>({models:[]})};
createRoot(document.getElementById('root')).render(<div style={{padding:16,height:'100%',display:'flex',flexDirection:'column'}}><ModelPicker connected onOpenChange={()=>{}}/></div>);
` }, bundle: true, write: false, outfile: 'model-configuration-fixture.js', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl' }, plugins: [{ name: 'empty-fixture-plugins', setup(context) {
  context.onResolve({ filter: /^ada:compiled-plugin-contributions$/ }, () => ({ path: 'empty', namespace: 'fixture' }));
  context.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const compiledPlugins=[];export const availableCompiledRefs=[];', loader: 'js' }));
} }] });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 850 }, reducedMotion: 'reduce' });const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('Model picker fixture:',error.message);});
  await page.setContent('<html><head></head><body><div id="root"></div></body></html>');
  for(const file of bundle.outputFiles){if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text});else await page.addScriptTag({content:file.text});}
  await page.locator('.model-trigger').click();const web=page.getByRole('switch',{name:'Web search',exact:true});
  await web.waitFor({timeout:5000}).catch(async error=>{console.error(await page.locator('body').innerText());console.error(await page.locator('.model-panel').evaluate(element=>({box:element.getBoundingClientRect().toJSON(),hidden:element.hidden,html:element.outerHTML.slice(0,800)})));throw error;});assert.equal(await web.isChecked(),false);assert.equal(await page.evaluate(()=>window.fixture.writes.length),0);
  await page.evaluate(()=>window.fixture.support(false));await page.getByRole('button',{name:'Refresh model information',exact:true}).click();await web.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>window.fixture.writes.length),0,'An older server must not receive an unsupported setting.');
  await page.evaluate(()=>window.fixture.support(true));await page.getByRole('button',{name:'Refresh model information',exact:true}).click();await web.waitFor();
  for(const width of [460,760]){await page.setViewportSize({width,height:850});await page.locator('.model-panel').screenshot({path:resolve(output,`models-${width}.png`)});}
  await page.evaluate(()=>window.fixture.hold=true);await web.click();await page.waitForFunction(()=>window.fixture.writes.length===1);
  const high=page.getByRole('group',{name:'Reasoning tiers',exact:true}).getByRole('button',{name:'High',exact:true});assert.equal(await high.isDisabled(),false);await high.click();
  const astra=page.getByRole('radio',{name:/GPT-6-Astra/});assert.equal(await astra.isDisabled(),false);await astra.click();
  assert.equal(await page.evaluate(()=>window.fixture.writes.length),1,'Only one configuration save may be in flight.');
  await page.evaluate(()=>{window.fixture.hold=false;window.fixture.release();});
  await page.waitForFunction(()=>window.fixture.writes.length===3&&window.fixture.state().configuration.selected==='codex/gpt-6-astra');
  const saved=await page.evaluate(()=>window.fixture.state().configuration);const route=saved.routes.find(route=>route.model==='codex/gpt-6.1-sol');assert.equal(route.nativeWeb,true);assert.equal(route.effort,'high');assert.equal(await web.isChecked(),false,'The option belongs to the selected Codex route.');
  await page.getByRole('radio',{name:/GPT-6.1-Sol/}).click();await page.waitForFunction(()=>window.fixture.state().configuration.selected==='codex/gpt-6.1-sol');assert.equal(await web.isChecked(),true);
  await page.getByRole('radio',{name:/GLM 5.3 Flash/}).click();await page.waitForFunction(()=>window.fixture.state().configuration.selected==='z-ai/glm-5.3-flash');assert.equal(await web.count(),0,'Non-Codex routes must not show Codex Web search.');
  assert.deepEqual(errors,[]);const report={scope:'Full ModelPicker renderer with fake versioned configuration API. No native app, owner data or model calls.',defaultOffWithoutWrite:true,oldServerWithoutCapabilityHidesOptionWithoutWrite:true,queuedWebReasoningAndSelectionPreserved:true,oneSaveAtATime:true,routeSpecificPreference:true,nonCodexOptionAbsent:true,widths:[460,760],nativeGeometryChecked:false};await writeFile(resolve(output,'verification.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
} finally { await browser.close(); }
