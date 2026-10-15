/** Native Apps UI qualification with fake launch actions and no external applications. */
import { _electron as electron } from 'playwright';
import { build } from 'esbuild';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = await mkdtemp(join(tmpdir(), 'Ada project UI '));
let app;
try {
  await build({ stdin: { contents: `
import React from 'react'; import {createRoot} from 'react-dom/client';
import {ExternalProjects} from './apps/desktop/src/renderer/external-projects.tsx';
import './apps/desktop/src/renderer/design-system/tokens.css';
const projects=['Cloak','Vox'].map(name=>({kind:'external-project',id:name.toLowerCase(),name,purpose:name==='Cloak'?'Keep Git projects outside OneDrive.':'Your vocal mix, as a microphone.',sourceRoot:'C:/Example/Projects/'+name,sourceStatus:'available',launchStatus:'available',host:'fixture-pc',launcher:null,capabilities:[],documentation:[]}));
window.actions=[];window.fail=false;
const bridge={externalProjects:async()=>projects,externalProjectAction:async action=>{window.actions.push(action);if(window.fail)throw Error('The installed app is unavailable.');return {status:'launched',path:'fixture.exe'}}};
createRoot(document.getElementById('root')).render(<ExternalProjects bridge={bridge}/>);
`, resolveDir: resolve('.'), loader: 'tsx' }, outfile: join(root,'renderer.js'), bundle:true, platform:'browser', target:'chrome148', define:{'process.env.NODE_ENV':'"production"'} });
  await writeFile(join(root,'index.html'), '<!doctype html><html lang="en"><meta charset="utf-8"><title>Ada project launchers fixture</title><link rel="stylesheet" href="renderer.css"><style>body{margin:0;padding:24px;background:#08090a;color:var(--text-primary);font:13px "Segoe UI",sans-serif}*{box-sizing:border-box}button{font:inherit}h3{font-size:12px}</style><div id="root"></div><script src="renderer.js"></script></html>');
  await writeFile(join(root,'main.cjs'), `const{app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({width:680,height:520,show:false,webPreferences:{contextIsolation:true,sandbox:true}});w.loadFile(${JSON.stringify(join(root,'index.html'))});});app.on('window-all-closed',()=>app.quit());`);
  app=await electron.launch({args:[join(root,'main.cjs')],env:{...process.env,ELECTRON_RUN_AS_NODE:undefined}});
  const page=await app.firstWindow();await page.getByRole('button',{name:'Open Vox',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open Vox',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Opened Vox.'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.actions),[{id:'vox',action:'launch'}]);
  await page.getByRole('button',{name:'Source folder',exact:true}).first().click();
  assert.deepEqual((await page.evaluate(()=>window.actions)).at(-1),{id:'cloak',action:'open-source'});
  await page.evaluate(()=>window.fail=true);await page.getByRole('button',{name:'Open Cloak',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'installed app is unavailable'}).waitFor();
  for(const width of [460,760]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,600),width);
    const layout=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,gaps:[...document.querySelectorAll('.external-project-actions')].map(row=>{const[a,b]=row.querySelectorAll('button');return b.getBoundingClientRect().left-a.getBoundingClientRect().right})}));
    assert.equal(layout.overflow,false);assert.ok(layout.gaps.every(gap=>gap>=10));
    await mkdir('artifacts/external-projects',{recursive:true});await page.screenshot({path:`artifacts/external-projects/apps-${width}.png`});
  }
  console.log('Native project launchers: structured actions, failure feedback, spacing and narrow/wide layout passed. No external app launched.');
}finally{await app?.close();assert.equal(resolve(root).startsWith(resolve(tmpdir())),true);await rm(root,{recursive:true,force:true});}
