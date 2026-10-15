import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { requireDesktopEntry } from './desktop-preflight.mjs';
await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada chat files '));
const instanceId=randomUUID(), token=randomBytes(32).toString('hex'), taskId=randomUUID(), commandId=randomUUID();
function imageFixture(width,height) {
 const chunk=(type,data)=>{const tag=Buffer.from(type),length=Buffer.alloc(4),sum=Buffer.alloc(4);length.writeUInt32BE(data.length);sum.writeUInt32BE(crc32(Buffer.concat([tag,data])));return Buffer.concat([length,tag,data,sum]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const pixels=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*(width*4+1)+1+x*4;pixels[i]=32;pixels[i+1]=100+Math.floor(y/height*100);pixels[i+2]=160;pixels[i+3]=255;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
const png=imageFixture(1600,900),portrait=imageFixture(500,1600);
const file={path:'house.png',hash:createHash('sha256').update(png).digest('hex'),bytes:png.length};
const tallFile={path:'tall.png',hash:createHash('sha256').update(portrait).digest('hex'),bytes:portrait.length};
const tasks=[{id:taskId,revision:1,goal:'Send the image.',model:'fixture',sourceCommandId:commandId,parentId:null,intent:'run',status:'completed',continuation:{result:{summary:'Here is the image.',files:[file,tallFile,{...file,path:'missing.png'}]}}}];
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
 if(u.pathname==='/v1/tasks/artifact'&&u.searchParams.get('id')===taskId&&u.searchParams.get('path')===tallFile.path){requests++;return answer({taskId,...tallFile,mediaType:'image/png',base64:portrait.toString('base64')});}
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
 await page.waitForFunction(()=>{const i=document.querySelector('.delivered-file img');return i?.complete&&i.naturalWidth===1600;});
 assert.match(await page.locator('.delivered-file [role=alert]').innerText(),/unavailable/);
 await page.getByRole('button',{name:'Open house.png',exact:true}).click();
 let view;
 for(let i=0;i<100;i++){view=desktop.windows().find(p=>p.url().includes('?artifact='));if(view)break;await new Promise(r=>setTimeout(r,50));}
 assert.ok(view,'The file viewer opened from chat.');await view.waitForSelector('.artifact-image');
 await view.waitForFunction(()=>document.querySelector('.artifact-image')?.naturalWidth===1600);
 const landscape=await view.evaluate(()=>{const image=document.querySelector('.artifact-image').getBoundingClientRect(),footer=document.querySelector('.artifact-footer').getBoundingClientRect();return{width:innerWidth,height:innerHeight,gap:footer.top-image.bottom};});
 assert.ok(Math.abs(landscape.gap-20)<=2,`Landscape image bottom inset should be 20px, got ${JSON.stringify(landscape)}`);
 assert.ok(landscape.height<500,'Landscape viewer should shrink around its image.');
 await mkdir('dist/evaluation',{recursive:true});await view.screenshot({path:'dist/evaluation/chat-files-landscape.png'});
 assert.ok(await view.getByRole('button',{name:'Save a copy',exact:true}).count());
 const savedPath=join(directory,'saved-house.png');
 await desktop.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},savedPath);
 await view.getByRole('button',{name:'Save a copy',exact:true}).click();
 await view.getByText('Copy saved',{exact:true}).waitFor();
 assert.deepEqual(await readFile(savedPath),png);
 const resized=await desktop.evaluate(({BrowserWindow},url)=>{const view=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL()===url);const bounds=view.getBounds();view.setSize(bounds.width+80,bounds.height+80);return view.getBounds();},view.url());
 await view.getByRole('button',{name:'Refresh file',exact:true}).click();
 await view.waitForFunction(()=>document.querySelector('.artifact-image')?.naturalWidth===1600);
 const refreshed=await desktop.evaluate(({BrowserWindow},url)=>BrowserWindow.getAllWindows().find(window=>window.webContents.getURL()===url).getBounds(),view.url());
 assert.deepEqual(refreshed,resized,'Refreshing must preserve a manually resized viewer.');
 await Promise.all([view.waitForEvent('close'),view.getByRole('button',{name:'Close file window',exact:true}).click().catch(error=>{if(!view.isClosed())throw error;})]);
 await page.getByRole('button',{name:'Open tall.png',exact:true}).click();
 for(let i=0;i<100;i++){view=desktop.windows().find(p=>p.url().includes('?artifact='));if(view)break;await new Promise(r=>setTimeout(r,50));}
 await view.waitForFunction(()=>document.querySelector('.artifact-image')?.naturalHeight===1600);
 const tall=await view.evaluate(()=>{const image=document.querySelector('.artifact-image').getBoundingClientRect(),footer=document.querySelector('.artifact-footer').getBoundingClientRect(),content=document.querySelector('.artifact-content');return{width:innerWidth,height:innerHeight,gap:footer.top-image.bottom,ratio:image.width/image.height,overflow:content.scrollHeight-content.clientHeight};});
 assert.ok(Math.abs(tall.gap-20)<=2,`Portrait image bottom inset should be 20px, got ${JSON.stringify(tall)}`);
 assert.ok(Math.abs(tall.ratio-500/1600)<0.001,'Portrait viewer must preserve image proportions.');
 assert.ok(tall.overflow<=1,'Portrait image must fit without a hidden or scrolling bottom edge.');
 assert.ok(requests>=3,'Chat, opening and viewer each retrieve verified bytes.');
 await page.setViewportSize({width:440,height:700});
 assert.equal(await page.locator('.delivered-file img').first().evaluate(i=>i.getBoundingClientRect().right<=document.documentElement.clientWidth),true);
 await mkdir('dist/evaluation',{recursive:true});await page.screenshot({path:'dist/evaluation/chat-files.png'});
 await view.screenshot({path:'dist/evaluation/chat-files-portrait.png'});
 console.log(JSON.stringify({inlineImage:true,fileViewer:true,saveAction:true,unavailableState:true,narrowFits:true,landscape,tall,userResizePreserved:true,requests}));
}finally{
 await desktop?.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
