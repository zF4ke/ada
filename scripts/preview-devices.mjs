import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

// Uses the production renderer with sample data for browser design checks.
const knowledge = { records: 1284, revisions: 3192, assets: 87, assetBytes: 182 * 1024 ** 2, sequence: 12 };
const sample = { local: { id: 'local', name: 'Desktop', host: '100.64.0.10', port: 43127, role: 'client-server', version: '0.6.0' }, enabled: true, listening: true, tailscale: true, knowledge,
  peers: [{ id: 'laptop', name: 'Laptop', host: '100.64.0.11', port: 43127, role: 'client-server', version: '0.6.0', enabled: true, intervalSeconds: 60, state: 'ready', lastSynced: new Date().toISOString(), knowledge },
    { id: 'office', name: 'Office PC', host: '100.64.0.12', port: 43127, role: 'client', version: '0.6.0', enabled: false, intervalSeconds: 60, state: 'offline', lastSeen: new Date(Date.now() - 86400000).toISOString() }], discovered: [{ name: 'Surface', host: '100.64.0.13', online: true, os: 'windows' }], conflicts: [] };
const bridge = `const sample=${JSON.stringify(sample)};window.ada={devices:async()=>sample,management:async()=>({clientAtLogin:false,serverAtLogin:true,components:{client:true,server:true},serverRunning:true,dataDirectory:'C:\\Users\\Owner\\AppData\\Local\\Ada',version:'0.6.0'}),configureManagement:async()=>{},deviceCommand:async c=>{if(c.action==='invite')return {code:'ada1:preview-code'};if(c.action==='enable')sample.enabled=c.enabled;if(c.action==='remove')sample.peers=sample.peers.filter(p=>p.id!==c.id);if(c.action==='configure')Object.assign(sample.peers.find(p=>p.id===c.id),c);return sample},hide:async()=>{},minimize:async()=>{},revealData:async()=>{},openServerManager:async()=>{}};`;
createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/') { response.setHeader('Content-Type', 'text/html'); response.end(`<html lang="en"><head><meta charset="utf-8"><title>Ada Server · Design preview</title><link rel="stylesheet" href="/renderer.css"></head><body><div id="root"></div><script>${bridge}</script><script src="/renderer.js"></script></body></html>`); }
    else if (['/renderer.css', '/renderer.js'].includes(path)) { response.setHeader('Content-Type', path.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(await readFile(`dist/desktop/renderer${path}`)); }
    else { response.writeHead(404); response.end(); }
  } catch { response.writeHead(500); response.end(); }
}).listen(5173, '127.0.0.1', () => console.log('Design preview: http://localhost:5173/?server-manager'));
