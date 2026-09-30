import { chromium } from 'playwright';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.cwd();
const panels = JSON.parse(await readFile('docs/architecture/atlas-content.json', 'utf8'));
const directory = path.join(root, 'docs/architecture/drawio');
async function documentationFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await documentationFiles(location));
    else if (entry.isFile()) files.push(location);
  }
  return files;
}
const files = await documentationFiles(path.join(root, 'docs'));
assert.deepEqual(files.filter(file => /\.html?$/i.test(file)), [], 'Documentation reading formats are Markdown and PDF');
for (const file of files.filter(file => file.endsWith('.md'))) {
  const markdown = await readFile(file, 'utf8');
  for (const match of markdown.matchAll(/\]\(<?([^\s)>]+)/g)) {
    const target = match[1];
    if (/^[a-z]+:/i.test(target)) continue;
    assert.ok(!/\.html?(?:[#?]|$)/i.test(target), 'Retired HTML reading link in ' + path.relative(root, file) + ': ' + target);
  }
}
await mkdir('artifacts/atlas', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 2 });
await page.context().setOffline(true);
const results = [];
try {
  for (const panel of panels) {
    const svg = await readFile(path.join(directory, panel.slug + '.svg'), 'utf8');
    const editable = await readFile(path.join(directory, panel.slug + '.drawio'), 'utf8');
    assert.ok(!/<(?:script|foreignObject)\b/i.test(svg), panel.slug + ' standalone SVG');
    assert.ok(!/(?:href|src)\s*=\s*["'](?:https?:|\/\/)/i.test(svg), panel.slug + ' has no remote assets');
    await page.setViewportSize({ width: 1000, height: 700 });
    // This wrapper exists only in browser memory; no HTML documentation is written.
    await page.setContent('<!doctype html><html lang="en"><meta charset="utf-8"><style>html,body{margin:0;background:#090b0c}main{max-width:960px;margin:auto;overflow:auto}svg{display:block;min-width:960px}</style><main>' + svg.replace(/^<\?xml[^>]*\?>\s*/, '') + '</main></html>');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('svg > title').textContent(), panel.title);
    assert.ok(await page.locator('svg > desc').textContent());
    assert.equal(await page.locator('svg [data-node]').count(), panel.nodes.length);
    const editableNodes = await page.evaluate(({ xml, slug }) => {
      const document = new DOMParser().parseFromString(xml, 'application/xml');
      if (document.querySelector('parsererror')) throw new Error('Invalid editable XML');
      const diagrams = document.querySelectorAll('diagram');
      if (diagrams.length !== 1 || diagrams[0].getAttribute('id') !== slug) throw new Error('Wrong editable diagram identity');
      return [...document.querySelectorAll('mxCell[vertex="1"]')].filter(cell => /^n\d+$/.test(cell.id)).length;
    }, { xml: editable, slug: panel.slug });
    assert.equal(editableNodes, panel.nodes.length, panel.slug + ' editable nodes');
    const violations = await page.locator('svg').evaluate(svg => {
      const problems = [];
      const check = (element, box, label) => {
        const bounds = element.getBBox();
        if (bounds.x < box.x - 1 || bounds.y < box.y - 1 || bounds.x + bounds.width > box.x + box.width + 1 || bounds.y + bounds.height > box.y + box.height + 1) problems.push(label);
      };
      for (const text of svg.querySelectorAll('text')) check(text, { x: 0, y: 0, width: 960, height: 600 }, 'outside canvas: ' + text.textContent);
      for (const group of svg.querySelectorAll('[data-node]')) {
        const rect = group.querySelector('rect').getBBox();
        for (const text of group.querySelectorAll('text')) check(text, { x: rect.x + 14, y: rect.y + 10, width: rect.width - 28, height: rect.height - 20 }, 'outside node: ' + text.textContent);
        const texts = [...group.querySelectorAll('text')].map(t => ({ text: t.textContent, b: t.getBBox() }));
        for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i].b, b = texts[j].b;
          if (a.y + a.height > b.y + .5 && b.y + b.height > a.y + .5 && a.x + a.width > b.x && b.x + b.width > a.x) problems.push('overlapping text: ' + texts[i].text + ' / ' + texts[j].text);
        }
      }
      return problems;
    });
    assert.deepEqual(violations, [], panel.slug + ' geometry');
    const pngPath = path.join(directory, panel.slug + '.png');
    await page.locator('svg').screenshot({ path: pngPath });
    const png = await readFile(pngPath);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', panel.slug + ' PNG signature');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    assert.deepEqual([width, height], [1920, 1200], panel.slug + ' PNG dimensions');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, panel.slug + ' no page overflow');
    assert.equal(await page.locator('main').evaluate(element => element.scrollWidth > element.clientWidth), true, panel.slug + ' remains locally scrollable at full resolution');
    results.push({ slug: panel.slug, violations, width, height, pngBytes: png.length, editableNodes });
  }
  const collection = await readFile(path.join(directory, 'ada-system.drawio'), 'utf8');
  const ids = await page.evaluate(xml => {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.querySelector('parsererror')) throw new Error('Invalid editable collection XML');
    return [...document.querySelectorAll('diagram')].map(diagram => diagram.getAttribute('id'));
  }, collection);
  assert.deepEqual(ids, panels.map(panel => panel.slug), 'Editable collection matches every standalone canvas');
  assert.equal((await documentationFiles(path.join(root, 'docs'))).filter(file => /\.html?$/i.test(file)).length, 0);
  await writeFile('artifacts/atlas/geometry.json', JSON.stringify({ panels: results, offlinePanels: panels.length, narrowViewport: 390, htmlDocumentationFiles: 0, rendering: 'Standalone SVG rendered in an in-memory wrapper' }, null, 2));
  console.log('PASS: ' + panels.length + ' standalone diagrams, text geometry, PNG/editable exports, narrow viewport and offline rendering; no HTML documentation');
} finally { await browser.close(); }
