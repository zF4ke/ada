import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm, mkdir, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'Ada background browser '));
  let latest: Record<string, unknown> = {};
  const html = `<!doctype html><meta charset="utf-8"><title>Ada private browser fixture</title><style>body{margin:0;background:#192c39;font:20px Segoe UI;color:white}input{position:absolute;left:20px;top:20px;width:380px;height:40px;font:20px Segoe UI}button{position:absolute;left:20px;top:90px;width:180px;height:40px}#marker{position:absolute;left:20px;top:160px;width:100px;height:50px;background:rgb(200,40,60)}#scroll{position:absolute;left:300px;top:90px;height:200px;width:200px;overflow:auto}#scroll div{height:1500px;background:linear-gradient(#142626,#b6e0da)}</style><input id="edit"><button id="button">Click fixture</button><div id="marker"></div><div id="scroll"><div>Scroll fixture</div></div><script>
const state={text:'',clicks:0,double:0,right:0,drags:0,keys:[],scroll:0};edit.oninput=()=>state.text=edit.value;edit.onkeydown=e=>{state.keys.push(e.key);state.keys=state.keys.slice(-12)};button.onclick=()=>{state.clicks++;button.textContent='Clicked '+state.clicks;marker.style.background='rgb(30,200,180)'};button.ondblclick=()=>state.double++;button.oncontextmenu=e=>{e.preventDefault();state.right++};button.onmousemove=e=>{if(e.buttons===1)state.drags++};setInterval(()=>{state.scroll=document.querySelector('#scroll').scrollTop;fetch('/state',{method:'POST',body:JSON.stringify(state)})},100);</script>`;
  const server = createServer(async (request, response) => {
    if (request.method === 'POST' && request.url === '/state') { let text = ''; for await (const chunk of request) text += chunk; latest = JSON.parse(text); response.end('ok'); }
    else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`, results: unknown[] = [];
  try {
    for (const kind of ['electron', 'chromium', 'edge']) {
      const worker = new BackgroundWorkspace(resolve('dist/server/AdaBackground.exe'), 5000), measurements: unknown[] = [];
      let target: { window: string; clientOffset: { x: number; y: number } } | undefined;
      try {
        latest = {};
        let executable: string, args: string[];
        if (kind === 'electron') {
          const main = join(root, 'main.cjs');
          await writeFile(main, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-renderer-accessibility');app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');app.whenReady().then(()=>{const view=new BrowserWindow({x:40,y:40,width:720,height:520,show:true,webPreferences:{backgroundThrottling:false}});view.loadURL(${JSON.stringify(url)});});`);
          executable = resolve('node_modules/electron/dist/electron.exe'); args = [main, `--user-data-dir=${join(root, 'electron-profile')}`];
        } else {
          executable = kind === 'edge' ? join(process.env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')
            : join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe');
          if (!await access(executable).then(() => true, () => false)) { results.push({ kind, unavailable: true }); continue; }
          args = [`--app=${url}`, '--window-size=720,520', '--disable-gpu', '--force-renderer-accessibility'];
        }
        const started = performance.now(); await worker.launch(executable, args, root, root); measurements.push({ phase: 'launch', ms: performance.now() - started });
        for (let count = 0; count < 100 && !target; count++) {
          target = ((await worker.request('windows')).value.windows as { window: string; title: string; clientOffset: { x: number; y: number } }[]).find(window => window.title.includes('Ada private browser fixture'));
          if (!target) await delay(50);
        }
        assert.ok(target, 'A browser must launch inside this desktop instead of reusing the owner profile.');
        await delay(300);
        const accessibility = await worker.request('inspect', { window: target.window }); measurements.push({ phase: 'accessibility', ...accessibility.value, target });
        const capture = async () => { const start = performance.now(), value = (await worker.request('capture', { window: target!.window })).value; measurements.push({ phase: 'capture', ms: performance.now() - start, bytes: Buffer.from(value.png as string, 'base64').length }); return value; };
        const first = await capture();
        async function act(action: string, x: number, y: number, extra: Record<string, unknown> = {}) {
          const observed = await capture(), start = performance.now();
          const controls = accessibility.value.controls as { type: string; name: string; x: number; y: number; width: number; height: number }[];
          const control = controls.find(item => item.type === 'ControlType.Document' && item.name === 'Ada private browser fixture' && [item.x, item.y, item.width, item.height].every(Number.isFinite));
          const bounds = (observed.target as { bounds: { Left: number; Top: number } }).bounds;
          const point = control ? { x: Math.round(control.x + x - bounds.Left), y: Math.round(control.y + y - bounds.Top) } : { x: x + target!.clientOffset.x, y: y + target!.clientOffset.y };
          try { const result = await worker.request('act', { window: target!.window, observation: observed.observation, action, ...point, ...extra }); measurements.push({ phase: action, accepted: true, method: result.value.method, dispatchClass: result.value.dispatchClass, ms: performance.now() - start }); }
          catch (error) { measurements.push({ phase: action, accepted: false, error: String(error), ms: performance.now() - start }); }
          await delay(150);
        }
        await act('click', 55, 110); await act('doubleClick', 55, 110); await act('rightClick', 55, 110);
        await act('click', 55, 40); await act('text', 55, 40, { text: 'Café 日本語 😀' }); await act('key', 55, 40, { key: 'Enter' });
        await act('scroll', 350, 130, { delta: -360 }); await act('drag', 55, 110, { toX: 110 + target.clientOffset.x, toY: 110 + target.clientOffset.y });
        await act('key', 55, 40, { key: 'Ctrl+A' });
        const inspection = await worker.request('inspect', { window: target.window });
        const scrolling = (inspection.value.controls as { control: string; actions: string[]; state: { verticalScrollable?: boolean } }[])
          .find(control => control.actions.includes('scrollControl') && control.state.verticalScrollable);
        assert.ok(scrolling, 'The fixture exposes a semantic scroll container.');
        await worker.request('act', { window: target.window, observation: inspection.value.observation, control: scrolling.control, action: 'scrollControl', vertical: 'pageForward' });
        await delay(250);
        measurements.push({ phase: 'semanticScroll', observedScroll: latest.scroll });
        const last = await capture();
        await mkdir('artifacts/background-workspace', { recursive: true }); await writeFile(`artifacts/background-workspace/${kind}.png`, Buffer.from(last.png as string, 'base64'));
        const captureChanged = createHash('sha256').update(first.png as string).digest('hex') !== createHash('sha256').update(last.png as string).digest('hex');
        const goalVerified = latest.text === 'Café 日本語 😀' && Number(latest.clicks) === 3 && latest.double === 1 && latest.right === 1 &&
          Array.isArray(latest.keys) && latest.keys.includes('Enter') && Number(latest.scroll) > 0 && captureChanged;
        results.push({ kind, observedState: latest, captureChanged, measurements, goalVerified,
          verifiedOperations: ['click', 'doubleClick', 'rightClick', 'Unicode text', 'Enter', 'accessibility scroll'], generalDragVerified: Number(latest.drags) > 0 });
      } catch (error) { results.push({ kind, error: String(error), measurements }); }
      finally { await worker.close(); }
    }
    await writeFile('artifacts/background-workspace/browser-result.json', JSON.stringify({ fixturesOnly: true, modelCalls: 0, ownerProfilesUsed: false, results }, null, 2));
    console.log(JSON.stringify(results.map(value => { const result = value as { kind: string; goalVerified?: boolean; observedState?: unknown; error?: string }; return { kind: result.kind, goalVerified: result.goalVerified, observedState: result.observedState, error: result.error }; })));
    assert.ok(results.every(value => (value as { goalVerified?: boolean }).goalVerified), 'Each browser must reach the exact fixture state for the claimed operations.');
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada background browser '))); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
