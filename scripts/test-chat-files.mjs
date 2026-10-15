import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';
await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada chat files '));
const instanceId=randomUUID(), token=randomBytes(32).toString('hex'), taskId=randomUUID(), commandId=randomUUID();
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==','base64');
const file={path:'house.png',hash:createHash('sha256').update(png).digest('hex'),bytes:png.length};
const tasks=[{id:taskId,revision:1,goal:'Send the image.',model:'fixture',sourceCommandId:commandId,parentId:null,intent:'run',status:'completed',continuation:{result:{summary:'Here is the image.',files:[file,{...file,path:'missing.png'}]}}}];
const messages=[{commandId,kind:'input.accepted',sequence:1,receivedAt:new Date().toISOString(),handling:'handled',content:'Send the house image.'}];
let requests=0;
const server=createServer(async(req,res)=>{
 if(req.headers.authorization!==`Bearer ${token}`){res.writeHead(401).end();return;}
 const u=new URL(req.url,'http://localhost');
 const answer=v=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(v));};
 if(u.pathname==='/v1/health')return answer({version:1,instanceId});
 if(u.pathname==='/v1/conversation'||u.pathname==='/v1/conversation/page')return answer({version:1,sequence:1,messages,tasks});
 if(u.pathname==='/v1/tasks')return answer(tasks);
 if(u.pathname==='/v1/tasks/progress')return answer([]);
 if(u.pathname==='/v1/events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');return;}
 if(u.pathname==='/v1/tasks/artifact'&&u.searchParams.get('id')===taskId&&u.searchParams.get('path')===file.path){requests++;return answer({taskId,...file,mediaType:'image/png',base64:png.toString('base64')});}
 res.statusCode=503;answer({message:'Unavailable in this fixture.'});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
await writeFile(join(directory,'connection.json'),JSON.stringify({version:1,instanceId,token,port:server.address().port,pid:process.pid}));
const env={...process.env,ADA_DATA_DIR:directory,ADA_NODE_PATH:process.execPath};delete env.ELECTRON_RUN_AS_NODE;delete env.OPENROUTER_API_KEY;
let desktop;
try{
 desktop=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:['dist/desktop/main.cjs'],env});
 await desktop.firstWindow();
 let page;
 for(let i=0;i<100;i++){page=desktop.windows().find(p=>p.url()==='ada://app/index.html');if(page)break;await new Promise(r=>setTimeout(r,50));}
 assert.ok(page);await page.evaluate(()=>window.ada.setKeepOpen(true));
 await page.waitForSelector('.delivered-file img',{timeout:15000});
 await page.waitForFunction(()=>{const i=document.querySelector('.delivered-file img');return i?.complete&&i.naturalWidth===1;});
 assert.match(await page.locator('.delivered-file [role=alert]').innerText(),/unavailable/);
 await page.getByRole('button',{name:'Open house.png',exact:true}).click();
 let view;
 for(let i=0;i<100;i++){view=desktop.windows().find(p=>p.url().includes('?artifact='));if(view)break;await new Promise(r=>setTimeout(r,50));}
 assert.ok(view,'The file viewer opened from chat.');await view.waitForSelector('.artifact-image');
 assert.ok(await view.getByRole('button',{name:'Save a copy',exact:true}).count());
 const savedPath=join(directory,'saved-house.png');
 await desktop.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},savedPath);
 await view.getByRole('button',{name:'Save a copy',exact:true}).click();
 await view.getByText('Copy saved',{exact:true}).waitFor();
 assert.deepEqual(await readFile(savedPath),png);
 assert.ok(requests>=3,'Chat, opening and viewer each retrieve verified bytes.');
 await page.setViewportSize({width:440,height:700});
 assert.equal(await page.locator('.delivered-file img').evaluate(i=>i.getBoundingClientRect().right<=document.documentElement.clientWidth),true);
 await mkdir('dist/evaluation',{recursive:true});await page.screenshot({path:'dist/evaluation/chat-files.png'});
 console.log(JSON.stringify({inlineImage:true,fileViewer:true,saveAction:true,unavailableState:true,narrowFits:true,requests}));
}finally{
 await desktop?.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
