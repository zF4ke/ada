import assert from 'node:assert/strict';

export async function verifyWindowExpand({ desktop, page, scope = page, location }) {
  const bounds = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'ada://app/index.html').getBounds());
  const settle = async () => { await page.waitForTimeout(700); };
  const button = scope.locator('.window-expand-toggle');
  const read = () => button.evaluate(b => {
    const icon = b.querySelector('svg'), s = getComputedStyle(b), i = getComputedStyle(icon), r = b.getBoundingClientRect();
    return { label: b.getAttribute('aria-label'), title: b.title, pressed: b.getAttribute('aria-pressed'), path: icon.querySelector('path').getAttribute('d'), transform: i.transform, background: s.backgroundColor, font: [s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight], position: [r.x,r.y], iconSize: [i.width,i.height] };
  });
  for (const width of [460, 680]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'ada://app/index.html'); w.emit('will-resize'); w.setSize(width,620); w.emit('resized'); }, width);
    await settle();
    const compactBounds = await bounds(), compact = await read();
    assert.equal(compact.label,'Expand window'); assert.equal(compact.title,'Expand window'); assert.equal(compact.pressed,'false'); assert.equal(compact.transform,'none');
    assert.equal(compact.path,'M9 3H3v6m0-6 6 6M15 3h6v6m0-6-6 6M3 15v6h6m-6 0 6-6M21 15v6h-6m6 0-6-6');
    await page.screenshot({path:`tmp/desktop/${location}-${width}-compact.png`});
    await button.click(); await settle();
    const expanded = await read(), expandedBounds = await bounds();
    assert.equal(expanded.label,'Compact window'); assert.equal(expanded.title,'Compact window'); assert.equal(expanded.pressed,'true'); assert.equal(expanded.transform,'none');
    assert.equal(expanded.path,compact.path); assert.deepEqual(expanded.iconSize,compact.iconSize); assert.deepEqual(expanded.font,compact.font); assert.notEqual(expanded.background,compact.background);
    assert.ok(expandedBounds.width > compactBounds.width && expandedBounds.height >= compactBounds.height);
    await page.screenshot({path:`tmp/desktop/${location}-${width}-expanded.png`});
    await button.click(); await settle();
    assert.deepEqual(await bounds(),compactBounds); const restored = await read(); assert.deepEqual(restored.position,compact.position);
    console.log(JSON.stringify({location,width,compact,expanded,compactBounds,expandedBounds,restored:await bounds()}));
  }
}
