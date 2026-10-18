/** Serve current diagrams for product-browser rendering and bounded PNG export. */
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve('docs/architecture/maps');
const panels = JSON.parse(await readFile('docs/architecture/atlas-content.json', 'utf8'));
const known = new Set(panels.map(panel => panel.slug));
const bannerRoot = resolve('docs/images/banners');
const banners = JSON.parse(await readFile(resolve(bannerRoot, 'content.json'), 'utf8'));
const knownBanners = new Set(banners.map(banner => banner.slug));
const port = Number(process.env.ADA_ATLAS_PORT ?? 5135);
const reportDirectory = resolve('artifacts/atlas');
await mkdir(reportDirectory, { recursive: true });
const server = http.createServer(async (request, response) => {
  try {
    const path = new URL(request.url, `http://127.0.0.1:${port}`).pathname;
    if (request.method === 'GET' && path === '/banner-manifest') return send('application/json', JSON.stringify(banners));
    if (request.method === 'GET' && path === '/banners') return send('text/html', '<!doctype html><html><title>Ada chapter banners</title><body style="background:#08090a;margin:24px">' + banners.map(banner => `<img src="/banners/${banner.slug}.svg" alt="${banner.title}" style="display:block;width:100%;margin-bottom:24px">`).join('') + '<script src="/render.js"></script></body></html>');
    if (request.method === 'GET' && /^\/banners\/[a-z]+\.svg$/.test(path)) {
      const slug = path.slice('/banners/'.length, -4);
      if (!knownBanners.has(slug)) throw Error('Unknown banner');
      return send('image/svg+xml', await readFile(resolve(bannerRoot, `${slug}.svg`)));
    }
    if (request.method === 'GET' && path === '/manifest') return send('application/json', JSON.stringify(panels));
    if (request.method === 'GET' && path === '/render.js') return send('text/javascript', await readFile('scripts/system_maps/render-browser.js'));
    if (request.method === 'POST' && (path === '/report' || path === '/banner-report' || path.startsWith('/export/') || path.startsWith('/export-banner/'))) {
      const chunks = []; let length = 0;
      for await (const chunk of request) { length += chunk.length; if (length > 4_000_000) throw Error('Export exceeds limit'); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      if (path === '/report' || path === '/banner-report') await writeFile(resolve(reportDirectory, path === '/report' ? 'geometry.json' : 'banners.json'), body);
      else {
        const isBanner = path.startsWith('/export-banner/');
        const slug = path.slice((isBanner ? '/export-banner/' : '/export/').length);
        if (!(isBanner ? knownBanners : known).has(slug) || body.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid PNG export');
        await writeFile(isBanner ? resolve(bannerRoot, `${slug}.png`) : resolve(root, 'png', `${slug}.png`), body);
      }
      return send('text/plain', 'saved');
    }
    if (request.method !== 'GET') throw Error('Unsupported method');
    const relative = path === '/' ? 'index.html' : path.slice(1);
    if (relative !== 'index.html' && !/^(svg|html)\/[\w-]+\.(svg|html)$/.test(relative)) throw Error('Unknown file');
    let content = await readFile(resolve(root, relative));
    if (relative === 'index.html') content = Buffer.from(content.toString().replace('</main>', '</main><script src="/render.js"></script>'));
    send(relative.endsWith('.svg') ? 'image/svg+xml' : 'text/html', content);
    function send(type, body) { response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); response.end(body); }
  } catch (error) { response.writeHead(400); response.end(String(error)); }
});
server.listen(port, '127.0.0.1', () => console.log(`Atlas preview and export: http://127.0.0.1:${port}/?export=1`));
