import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';

// Rasterize the original vector at each Windows icon size; PNG-backed ICO entries
// retain transparency and avoid scaling one small bitmap across different DPIs.
const root = 'apps/desktop/assets';
const svg = await readFile(`${root}/ada.svg`, 'utf8');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
  await page.screenshot({ path: `${root}/ada.png`, omitBackground: true });
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256], images = [];
  for (const size of sizes) { await page.setViewportSize({ width: size, height: size }); images.push(await page.screenshot({ omitBackground: true })); }
  const header = Buffer.alloc(6 + images.length * 16); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const entry = 6 + index * 16, size = sizes[index];
    header[entry] = size === 256 ? 0 : size; header[entry + 1] = header[entry];
    header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8); header.writeUInt32LE(offset, entry + 12); offset += image.length;
  });
  await writeFile(`${root}/ada.ico`, Buffer.concat([header, ...images]));
  await writeFile(`${root}/tray.png`, images[3]);
} finally { await browser.close(); }
