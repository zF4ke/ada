import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
await build({entryPoints:['scripts/fixtures/navigation-lifecycle.ts'],outfile:'tmp/navigation-lifecycle/main.cjs',bundle:true,platform:'node',format:'cjs',external:['electron']});
await build({entryPoints:['apps/desktop/src/navigation-preload.ts'],outfile:'tmp/navigation-lifecycle/navigation-preload.cjs',bundle:true,platform:'node',format:'cjs',external:['electron']});
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
const desktop=await electron.launch({executablePath:resolve('node_modules/electron/dist/electron.exe'),args:[resolve('tmp/navigation-lifecycle/main.cjs')],env});
try{
 await desktop.firstWindow();
 for(let i=0;i<100&&!await desktop.evaluate(()=>Boolean(globalThis.navigationFixture));i++) await new Promise(done=>setTimeout(done,20));
 const state=await desktop.evaluate(({BrowserWindow})=>{
  const owner=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='ada://app/index.html');
  const rail=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('?navigation'));
  return {ownerVisible:owner.isVisible(),railVisible:rail?.isVisible()??false};
 });
 console.log(JSON.stringify(state));
 assert.equal(state.ownerVisible,true);
 assert.equal(state.railVisible,true,'Sidebar must appear when its owner was shown before navigation finished loading.');
 const hidden=await desktop.evaluate(()=>{
  const {owner,navigation}=globalThis.navigationFixture;
  owner.hide();navigation.setCompact(false);
  return navigation.rail.isVisible();
 });
 assert.equal(hidden,false,'Reconciliation must not reveal a hidden owner.');
 const compact=await desktop.evaluate(()=>{
  const {owner,navigation}=globalThis.navigationFixture;
  owner.show();navigation.setCompact(true);owner.focus();
  return navigation.rail.isVisible();
 });
 assert.equal(compact,false,'Focus must preserve the intentionally hidden sidebar during compact sharing.');
 const restored=await desktop.evaluate(()=>{
  const {owner,navigation}=globalThis.navigationFixture;
  navigation.setCompact(false);
  return {visible:navigation.rail.isVisible(),ownerFocused:owner.isFocused()};
 });
 assert.deepEqual(restored,{visible:true,ownerFocused:true},'Leaving compact mode restores the sidebar without taking focus.');
 const cleaned=await desktop.evaluate(async()=>{
  const {owner,navigation,baselineFocusListeners}=globalThis.navigationFixture;
  await new Promise(done=>{navigation.rail.once('closed',done);navigation.rail.close();});
  return {actual:owner.listenerCount('focus'),baseline:baselineFocusListeners};
 });
 assert.equal(cleaned.actual,cleaned.baseline,'Closing navigation removes its focus listener.');
 console.log('Startup visibility, hidden owner, compact sharing, focus preservation and listener cleanup passed.');
}finally{await desktop.close();}
